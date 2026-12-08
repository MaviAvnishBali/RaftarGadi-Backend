import { Injectable } from '@nestjs/common';
import { Coupon, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { AppException } from '../../../common/exceptions/app.exception';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CreateCouponDto, DiscountType } from '../dto/create-coupon.dto';
import { UpdateCouponDto } from '../dto/update-coupon.dto';

/**
 * A booking holds its offer until it is cancelled. Counting live bookings means a
 * cancelled or expired booking frees the offer without any extra bookkeeping.
 */
const LIVE = { status: { not: 'CANCELLED' as const } };

export interface PromoTrip {
  customerId: string;
  amount: number;
  vehicleTypeId?: string;
}

const refuse = (message: string) => new AppException('PROMO_NOT_APPLICABLE', message, 400);

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Checks every rule and returns the money off. Throws with a message for the customer. */
  async evaluate(db: Prisma.TransactionClient, code: string, trip: PromoTrip) {
    const coupon = await db.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
    const now = new Date();
    if (!coupon || !coupon.isActive || now < coupon.validFrom || now > coupon.validTo) {
      throw refuse('This code is not valid.');
    }
    const types = coupon.vehicleTypeIds ?? [];
    if (types.length && trip.vehicleTypeId && !types.includes(trip.vehicleTypeId)) {
      throw refuse('This code does not apply to this vehicle.');
    }
    if (coupon.minBookingAmount && trip.amount < coupon.minBookingAmount) {
      throw refuse(`This code needs a fare of at least ₹${coupon.minBookingAmount}.`);
    }
    const { customerId } = trip;
    if (coupon.firstRideOnly && (await db.booking.count({ where: { customerId, ...LIVE } })) > 0) {
      throw refuse('This code is for your first ride only.');
    }
    const mine = await db.booking.count({ where: { customerId, couponId: coupon.id, ...LIVE } });
    if (mine >= coupon.perCustomerLimit) {
      throw refuse('You have already used this code.');
    }
    const used = await db.booking.aggregate({
      where: { couponId: coupon.id, ...LIVE },
      _count: true,
      _sum: { discountAmount: true },
    });
    if (coupon.maxUses && used._count >= coupon.maxUses) {
      throw refuse('This offer has been fully used.');
    }
    const discount = this.discountFor(coupon, trip.amount);
    if (coupon.budget && (used._sum.discountAmount ?? 0) + discount > coupon.budget) {
      throw refuse('This offer has been fully used.');
    }
    return { coupon, discount };
  }

  /** [evaluate] for use inside the booking transaction, safe against simultaneous bookings. */
  async reserve(tx: Prisma.TransactionClient, code: string, trip: PromoTrip) {
    // Held until commit: one booking at a time per customer, then per offer.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${trip.customerId}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${code.trim().toUpperCase()}))`;
    return this.evaluate(tx, code, trip);
  }

  private discountFor(coupon: Coupon, amount: number): number {
    let discount =
      coupon.discountType === DiscountType.FLAT
        ? coupon.discountValue
        : (amount * coupon.discountValue) / 100;
    if (coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
    return Math.round(Math.min(discount, amount) * 100) / 100;
  }

  private async customerId(userId: string): Promise<string> {
    const customer = await this.prisma.customer.findUnique({ where: { userId } });
    if (!customer) throw refuse('Customer profile not found.');
    return customer.id;
  }

  async validateForUser(userId: string, code: string, amount: number, vehicleTypeId?: string) {
    const customerId = await this.customerId(userId);
    const { coupon, discount } = await this.evaluate(this.prisma, code, {
      customerId,
      amount,
      vehicleTypeId,
    });
    return { code: coupon.code, discountAmount: discount };
  }

  /** Offers this customer can still use, without the internal limits and budget. */
  async offersFor(userId: string) {
    const customerId = await this.customerId(userId);
    const now = new Date();
    const coupons = await this.prisma.coupon.findMany({
      where: { isActive: true, validFrom: { lte: now }, validTo: { gte: now } },
      orderBy: { createdAt: 'desc' },
    });
    const offers = [];
    for (const c of coupons) {
      // ponytail: a few queries per offer; batch them if there are ever dozens live.
      const usable = await this.evaluate(this.prisma, c.code, {
        customerId,
        amount: Number.MAX_SAFE_INTEGER,
      }).then(
        () => true,
        () => false,
      );
      if (usable) {
        offers.push({
          code: c.code,
          description: c.description,
          discountType: c.discountType,
          discountValue: c.discountValue,
          maxDiscount: c.maxDiscount,
          minBookingAmount: c.minBookingAmount,
          firstRideOnly: c.firstRideOnly,
          validTo: c.validTo,
        });
      }
    }
    return offers;
  }

  async createCoupon(dto: CreateCouponDto) {
    const code = dto.code.toUpperCase();
    if (await this.prisma.coupon.findUnique({ where: { code } })) {
      throw AppException.conflict('Coupon code already exists');
    }
    this.assertSensible(dto);
    return this.prisma.coupon.create({ data: { ...dto, code } });
  }

  async updateCoupon(id: string, dto: UpdateCouponDto) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id } });
    if (!coupon) throw AppException.notFound('Coupon not found');
    this.assertSensible({ ...coupon, ...dto });
    return this.prisma.coupon.update({ where: { id }, data: dto as Prisma.CouponUpdateInput });
  }

  private assertSensible(c: {
    discountType: string;
    discountValue: number;
    maxDiscount?: number | null;
    validFrom: Date | string;
    validTo: Date | string;
  }) {
    if (c.discountType === DiscountType.PERCENTAGE && (c.discountValue > 100 || !c.maxDiscount)) {
      throw refuse('A percentage offer needs a value up to 100 and a maximum discount.');
    }
    if (new Date(c.validTo) <= new Date(c.validFrom)) {
      throw refuse('The end date must be after the start date.');
    }
  }

  /** Every offer with how often it was used and what it has cost. */
  async getCoupons(query: PaginationDto) {
    const [items, total] = await Promise.all([
      this.prisma.coupon.findMany({
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.coupon.count(),
    ]);
    const usage = await this.prisma.booking.groupBy({
      by: ['couponId'],
      where: { couponId: { in: items.map((c) => c.id) }, ...LIVE },
      _count: true,
      _sum: { discountAmount: true },
    });
    return {
      items: items.map((c) => {
        const u = usage.find((row) => row.couponId === c.id);
        return { ...c, uses: u?._count ?? 0, spent: u?._sum.discountAmount ?? 0 };
      }),
      meta: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) },
    };
  }

  /** Discounted trips, newest first, for spotting abuse. */
  async getTrips(couponId: string) {
    return this.prisma.booking.findMany({
      where: { couponId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        bookingNumber: true,
        status: true,
        discountAmount: true,
        estimatedFare: true,
        finalFare: true,
        createdAt: true,
        customer: { select: { user: { select: { name: true, phone: true } } } },
        driver: { select: { user: { select: { name: true, phone: true } } } },
      },
    });
  }

  async deactivateCoupon(id: string) {
    return this.updateCoupon(id, { isActive: false });
  }
}
