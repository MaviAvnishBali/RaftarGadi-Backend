import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../../database/prisma.service';
import { WalletsService } from '../wallets/services/wallets.service';
import { BookingTripCompletedEvent } from '../bookings/events/booking.events';
import { AppException } from '../../common/exceptions/app.exception';

export interface CreateIncentivePlanDto {
  title: string;
  description?: string;
  period?: 'DAILY' | 'WEEKLY';
  targetTrips: number;
  bonusAmount: number;
}

@Injectable()
export class IncentivesService {
  private readonly logger = new Logger(IncentivesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly walletsService: WalletsService,
  ) {}

  private getPeriodBounds(period: string): { key: string; start: Date } {
    const now = new Date();
    if (period === 'WEEKLY') {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const dayNum = d.getUTCDay() || 7;
      d.setUTCDate(d.getUTCDate() - dayNum + 1); // Monday start
      const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
      return {
        key: `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
        start: d,
      };
    }
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return {
      key: start.toISOString().slice(0, 10),
      start,
    };
  }

  async listPlans() {
    return this.prisma.incentivePlan.findMany({
      orderBy: [{ isActive: 'desc' }, { targetTrips: 'asc' }],
    });
  }

  async createPlan(dto: CreateIncentivePlanDto) {
    if (!dto.title?.trim() || dto.targetTrips < 1 || dto.bonusAmount <= 0) {
      throw new AppException('BAD_REQUEST', 'Invalid incentive plan parameters', 400);
    }
    return this.prisma.incentivePlan.create({
      data: {
        title: dto.title.trim(),
        description: dto.description?.trim(),
        period: dto.period === 'WEEKLY' ? 'WEEKLY' : 'DAILY',
        targetTrips: dto.targetTrips,
        bonusAmount: dto.bonusAmount,
      },
    });
  }

  async togglePlan(id: string, isActive: boolean) {
    return this.prisma.incentivePlan.update({
      where: { id },
      data: { isActive },
    });
  }

  async getDriverIncentives(userId: string) {
    const driver = await this.prisma.driver.findUnique({ where: { userId } });
    if (!driver) throw new AppException('NOT_FOUND', 'Driver not found', 404);

    const plans = await this.prisma.incentivePlan.findMany({
      where: { isActive: true },
      orderBy: [{ period: 'asc' }, { targetTrips: 'asc' }],
    });

    const daily = this.getPeriodBounds('DAILY');
    const weekly = this.getPeriodBounds('WEEKLY');

    const [dailyTrips, weeklyTrips, payouts] = await Promise.all([
      this.prisma.booking.count({
        where: {
          driverId: driver.id,
          status: 'TRIP_COMPLETED',
          tripCompletedAt: { gte: daily.start },
        },
      }),
      this.prisma.booking.count({
        where: {
          driverId: driver.id,
          status: 'TRIP_COMPLETED',
          tripCompletedAt: { gte: weekly.start },
        },
      }),
      this.prisma.driverIncentivePayout.findMany({
        where: {
          driverId: driver.id,
          periodKey: { in: [daily.key, weekly.key] },
        },
      }),
    ]);

    const awardedSet = new Set(payouts.map((p) => `${p.planId}:${p.periodKey}`));

    return {
      dailyTrips,
      weeklyTrips,
      plans: plans.map((plan) => {
        const periodKey = plan.period === 'WEEKLY' ? weekly.key : daily.key;
        const currentTrips = plan.period === 'WEEKLY' ? weeklyTrips : dailyTrips;
        const achieved = awardedSet.has(`${plan.id}:${periodKey}`) || currentTrips >= plan.targetTrips;
        return {
          id: plan.id,
          title: plan.title,
          description: plan.description,
          period: plan.period,
          targetTrips: plan.targetTrips,
          bonusAmount: plan.bonusAmount,
          currentTrips,
          progress: Math.min(1, currentTrips / plan.targetTrips),
          achieved,
        };
      }),
    };
  }

  @OnEvent('booking.trip_completed')
  async handleTripCompleted(event: BookingTripCompletedEvent) {
    try {
      const booking = await this.prisma.booking.findUnique({
        where: { id: event.bookingId },
        select: { driverId: true },
      });
      if (!booking?.driverId) return;

      const driverId = booking.driverId;
      const plans = await this.prisma.incentivePlan.findMany({ where: { isActive: true } });
      if (plans.length === 0) return;

      const daily = this.getPeriodBounds('DAILY');
      const weekly = this.getPeriodBounds('WEEKLY');

      const [dailyTrips, weeklyTrips] = await Promise.all([
        this.prisma.booking.count({
          where: { driverId, status: 'TRIP_COMPLETED', tripCompletedAt: { gte: daily.start } },
        }),
        this.prisma.booking.count({
          where: { driverId, status: 'TRIP_COMPLETED', tripCompletedAt: { gte: weekly.start } },
        }),
      ]);

      for (const plan of plans) {
        const isWeekly = plan.period === 'WEEKLY';
        const periodKey = isWeekly ? weekly.key : daily.key;
        const count = isWeekly ? weeklyTrips : dailyTrips;
        if (count < plan.targetTrips) continue;

        const existing = await this.prisma.driverIncentivePayout.findUnique({
          where: {
            planId_driverId_periodKey: { planId: plan.id, driverId, periodKey },
          },
        });
        if (existing) continue;

        await this.prisma.driverIncentivePayout.create({
          data: {
            planId: plan.id,
            driverId,
            periodKey,
            tripsCompleted: count,
            bonusAmount: plan.bonusAmount,
          },
        });

        await this.walletsService.addBonus(
          driverId,
          plan.bonusAmount,
          `Trip Target Incentive: ${plan.title} (${count}/${plan.targetTrips} trips)`,
        );
        this.logger.log(`Awarded ₹${plan.bonusAmount} incentive (${plan.title}) to driver ${driverId}`);
      }
    } catch (err) {
      this.logger.error(`Failed to evaluate incentives for booking ${event.bookingId}: ${err}`);
    }
  }
}
