import { Injectable } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  DashboardStats,
  RevenueReport,
  DriverPerformanceReport,
  BookingTrend,
} from '../interfaces/report.interfaces';

@Injectable()
export class ReportsRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ponytail: per-process cache, move to Redis only if instances must agree to the second
  private dashboard?: { at: number; stats: Promise<DashboardStats> };

  async getDashboardStats(): Promise<DashboardStats> {
    if (!this.dashboard || Date.now() - this.dashboard.at > 60_000) {
    const stats = this.loadDashboardStats();
    this.dashboard = { at: Date.now(), stats };
    stats.catch(() => (this.dashboard = undefined)); // never cache a failure
    }
    return this.dashboard.stats;
  }

  private async loadDashboardStats(): Promise<DashboardStats> {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [
      totalCustomers,
      totalDrivers,
      activeDrivers,
      totalBookings,
      activeBookings,
      completedBookings,
      cancelledBookings,
      pendingKyc,
      openTickets,
      totalRevenueAgg,
      todayRevenueAgg,
      ratingAgg,
    ] = await Promise.all([
      this.prisma.customer.count(),
      this.prisma.driver.count(),
      this.prisma.driver.count({ where: { status: { in: ['ONLINE', 'BUSY'] } } }),
      this.prisma.booking.count(),
      this.prisma.booking.count({
        where: {
          status: { in: ['SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'TRIP_STARTED'] },
        },
      }),
      this.prisma.booking.count({ where: { status: { in: ['COMPLETED', 'TRIP_COMPLETED'] } } }),
      this.prisma.booking.count({ where: { status: 'CANCELLED' } }),
      this.prisma.driver.count({ where: { kycStatus: { in: ['PENDING', 'SUBMITTED'] } } }),
      this.prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      this.prisma.booking.aggregate({
        where: { status: { in: ['COMPLETED', 'TRIP_COMPLETED'] } },
        _sum: { finalFare: true },
      }),
      this.prisma.booking.aggregate({
        where: { status: { in: ['COMPLETED', 'TRIP_COMPLETED'] }, createdAt: { gte: todayStart } },
        _sum: { finalFare: true },
      }),
      this.prisma.rating.aggregate({
        _avg: { rating: true },
      }),
    ]);

    const totalRevenue = totalRevenueAgg._sum?.finalFare || 0;
    const todayRevenue = todayRevenueAgg._sum?.finalFare || 0;
    const avgRating = ratingAgg._avg?.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : 0.0;
    const totalDecided = completedBookings + cancelledBookings;
    const completionRate = totalDecided > 0 ? Number(((completedBookings / totalDecided) * 100).toFixed(1)) : 100.0;

    return {
      totalCustomers: totalCustomers || 0,
      totalDrivers: totalDrivers || 0,
      activeDrivers: activeDrivers || 0,
      totalBookings: totalBookings || 0,
      activeBookings: activeBookings || 0,
      completedBookings: completedBookings || 0,
      cancelledBookings: cancelledBookings || 0,
      totalRevenue,
      todayRevenue,
      pendingKyc: pendingKyc || 0,
      pendingVerifications: pendingKyc || 0,
      completionRate,
      averageRating: avgRating,
      openTickets: openTickets || 0,
    };
  }

  async getRevenueReport(from: Date, to: Date): Promise<RevenueReport> {
    const where = {
      status: { in: ['COMPLETED', 'TRIP_COMPLETED'] as BookingStatus[] },
      createdAt: { gte: from, lte: to },
    };
    const [agg, byDay, byType, types] = await Promise.all([
      this.prisma.booking.aggregate({
        where,
        _count: true,
        _sum: { finalFare: true, platformFee: true },
        _avg: { finalFare: true },
      }),
      // Weekday in Indian time; created_at is stored as UTC
      this.prisma.$queryRaw<{ dow: number; amount: number }[]>`
        SELECT EXTRACT(DOW FROM created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::int AS dow,
               COALESCE(SUM(final_fare), 0)::float8 AS amount
        FROM bookings
        WHERE status IN ('COMPLETED', 'TRIP_COMPLETED') AND created_at BETWEEN ${from} AND ${to}
        GROUP BY 1`,
      this.prisma.booking.groupBy({ by: ['vehicleTypeId'], where, _count: true, _sum: { finalFare: true } }),
      this.prisma.vehicleType.findMany({ select: { id: true, name: true } }),
    ]);

    const totalRevenue = agg._sum?.finalFare || 0;
    const totalPlatformFees = agg._sum?.platformFee || Math.round(totalRevenue * 0.15);

    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dailyStats = [1, 2, 3, 4, 5, 6, 0].map((dow) => ({
      date: days[dow],
      amount: byDay.find((d) => d.dow === dow)?.amount ?? 0,
    }));

    const names = new Map(types.map((t) => [t.id, t.name]));
    const revenueByVehicleType = byType.map((g) => ({
      vehicleType: names.get(g.vehicleTypeId) || 'Standard',
      revenue: Math.round(g._sum?.finalFare || 0),
      trips: g._count,
    }));

    return {
      totalRevenue,
      totalTrips: agg._count,
      averageFare: agg._avg?.finalFare ? Math.round(agg._avg.finalFare) : 0,
      totalPlatformFees,
      platformCommission: totalPlatformFees,
      driverPayouts: Math.round(totalRevenue - totalPlatformFees),
      dailyStats,
      revenueByVehicleType,
    };
  }

  async getDriverPerformanceReport(): Promise<DriverPerformanceReport[]> {
    const drivers = await this.prisma.driver.findMany({
      select: { id: true, avgRating: true, user: { select: { name: true } } },
      orderBy: { totalTrips: 'desc' },
      take: 500, // top 500 by trips
    });
    const totals = await this.prisma.booking.groupBy({
      by: ['driverId'],
      where: {
        driverId: { in: drivers.map((d) => d.id) },
        status: { in: ['COMPLETED', 'TRIP_COMPLETED'] },
      },
      _count: true,
      _sum: { finalFare: true },
    });
    const byDriver = new Map(totals.map((t) => [t.driverId, t]));

    return drivers.map((d) => ({
      driverId: d.id,
      driverName: d.user?.name || 'Driver',
      totalTrips: byDriver.get(d.id)?._count ?? 0,
      totalEarnings: byDriver.get(d.id)?._sum?.finalFare ?? 0,
      averageRating: d.avgRating || 5.0,
      cancellationRate: 0,
    }));
  }

  async getBookingTrends(
    from: Date,
    to: Date,
    interval: 'day' | 'week' | 'month',
  ): Promise<BookingTrend[]> {
    const byStatus = await this.prisma.booking.groupBy({
      by: ['status'],
      where: { createdAt: { gte: from, lte: to } },
      _count: true,
      _sum: { finalFare: true },
    });
    const done = byStatus.filter((g) => g.status === 'COMPLETED' || g.status === 'TRIP_COMPLETED');

    return [
      {
        date: new Date().toISOString(),
        totalBookings: byStatus.reduce((n, g) => n + g._count, 0),
        completedBookings: done.reduce((n, g) => n + g._count, 0),
        cancelledBookings: byStatus.find((g) => g.status === 'CANCELLED')?._count ?? 0,
        revenue: done.reduce((n, g) => n + (g._sum?.finalFare || 0), 0),
      },
    ];
  }
}
