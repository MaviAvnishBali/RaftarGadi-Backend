import { Injectable, Logger, HttpStatus, Optional, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BookingsRepository } from '../repositories/bookings.repository';
import { BookingStateMachineService } from './booking-state-machine.service';
import { CreateBookingDto } from '../dto/create-booking.dto';
import { BookingQueryDto } from '../dto/booking-query.dto';
import { AdminBookingQueryDto } from '../dto/admin-booking-query.dto';
import { PaginatedResponse } from '../../../common/dto/pagination.dto';
import { AppException } from '../../../common/exceptions/app.exception';
import { PrismaService } from '../../../database/prisma.service';
import { RedisService } from '../../../config/redis.service';
import { ServiceableAreasService } from '../../serviceable-areas/services/serviceable-areas.service';
import { BookingStatus } from '@prisma/client';
import { Role } from '../../../common/enums';
import { PricingService } from '../../pricing/services/pricing.service';
import { randomInt } from 'crypto';
import {
  BookingCreatedEvent,
  BookingDriverAssignedEvent,
  BookingTripStartedEvent,
  BookingTripCompletedEvent,
  BookingCancelledEvent,
} from '../events/booking.events';
import { BOOKABLE_VEHICLE_TYPE } from '../../vehicles/bookable';
import { PLATFORM_COMMISSION_PERCENT, platformCommission } from '../../../common/commission';
import { TollService } from '../../pricing/services/toll.service';
import { CouponsService } from '../../coupons/services/coupons.service';
import { QuoteBookingDto } from '../dto/quote-booking.dto';

@Injectable()
export class BookingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookingsService.name);
  private expiryInterval?: NodeJS.Timeout;

  constructor(
    private readonly bookingsRepo: BookingsRepository,
    private readonly stateMachine: BookingStateMachineService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly redisService: RedisService,
    private readonly pricingService: PricingService,
    @Optional() private readonly serviceableAreasService?: ServiceableAreasService,
    @Optional() private readonly couponsService?: CouponsService,
    @Optional() private readonly tollService?: TollService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Immediate startup sweep to expire any lingering stale test bookings
    this.expireStaleRequestedBookings(300).catch((err) =>
      this.logger.warn(`Startup stale booking sweep error: ${err}`),
    );

    // Periodic sweep every 15 seconds. The lock expires on its own, so with several
    // processes running only one of them sweeps in each window.
    this.expiryInterval = setInterval(() => {
      this.redisService
        .acquireLock('sweep:booking-expiry', 14)
        .then((won) => (won ? this.expireStaleRequestedBookings(300) : 0))
        .catch((err) => this.logger.warn(`Periodic stale booking sweep error: ${err}`));
    }, 15000);
  }

  onModuleDestroy(): void {
    if (this.expiryInterval) {
      clearInterval(this.expiryInterval);
    }
  }

  private generateBookingNumber(): string {
    const randomChars = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `BK-${randomChars}`;
  }

  async createBooking(
    customerId: string,
    dto: CreateBookingDto,
    idempotencyKey?: string,
  ): Promise<unknown> {
    if (idempotencyKey) {
      const existing = await this.prisma.booking.findFirst({
        where: { idempotencyKey, customer: { userId: customerId } },
      });
      if (existing) return existing;
    }

    const account = await this.prisma.user.findUnique({ where: { id: customerId } });
    if (account?.phone.startsWith('g_')) {
      throw new AppException('PHONE_REQUIRED', 'Add your phone number before booking.', 400);
    }

    // Strictly validate that customer pickup point falls within an active operational area
    if (this.serviceableAreasService && typeof dto.pickupLat === 'number' && typeof dto.pickupLng === 'number') {
      await this.serviceableAreasService.validateServiceability(
        dto.pickupLat,
        dto.pickupLng,
        dto.pickupAddress,
        'pickup',
      );
    }

    // Strictly validate that customer drop point falls within an active operational area
    if (this.serviceableAreasService && typeof dto.dropLat === 'number' && typeof dto.dropLng === 'number') {
      await this.serviceableAreasService.validateServiceability(
        dto.dropLat,
        dto.dropLng,
        dto.dropAddress,
        'drop',
      );
    }

    const bookingNumber = this.generateBookingNumber();

    let customer = await this.prisma.customer.findFirst({
      where: { OR: [{ id: customerId }, { userId: customerId }] },
    });
    if (!customer) {
      const user = await this.prisma.user.findUnique({
        where: { id: customerId },
      });
      if (user) {
        customer = await this.prisma.customer.create({
          data: { userId: user.id },
        });
      }
    }
    const effectiveCustomerId = customer ? customer.id : customerId;

    const allTypes = await this.prisma.vehicleType.findMany({ where: BOOKABLE_VEHICLE_TYPE });
    let vehicleTypeId = dto.vehicleTypeId;
    if (!vehicleTypeId || !vehicleTypeId.includes('-')) {
      const vName = (dto.vehicleType || dto.vehicleTypeId || 'bike').toLowerCase();
      const matched = allTypes.find((vt) => {
        const n = vt.name.toLowerCase();
        if (vName.includes('bike') && (n.includes('bike') || n.includes('2-wheeler'))) return true;
        if (vName.includes('auto') && (n.includes('3-wheeler') || n.includes('auto'))) return true;
        if (vName.includes('mini') && (n.includes('tata ace') || n.includes('chota'))) return true;
        if (vName.includes('truck') && (n.includes('407') || n.includes('bolero') || n.includes('truck'))) return true;
        return n.includes(vName);
      });
      vehicleTypeId = matched?.id;
    }
    if (!allTypes.some((vt) => vt.id === vehicleTypeId)) {
      throw new AppException(
        'VEHICLE_TYPE_UNAVAILABLE',
        'This vehicle type is not available. Please choose another.',
        400,
      );
    }

    if (dto.paymentMethod && dto.paymentMethod !== 'CASH') {
      throw new AppException('BAD_REQUEST', 'Online payment is not available yet. Please pay by cash.', 400);
    }

    const { fare, durationMin, tollAmount } = await this.priceTrip(vehicleTypeId!, dto);

    const booking = await this.prisma.$transaction(async (tx) => {
      // A code that cannot be applied fails the booking, so nobody pays more than they were shown.
      const promo = dto.couponCode
        ? await this.couponsService!.reserve(tx, dto.couponCode, {
            customerId: effectiveCustomerId,
            amount: fare.totalFare,
            vehicleTypeId,
          })
        : null;

      const created = await tx.booking.create({
        data: {
          bookingNumber,
          customer: { connect: { id: effectiveCustomerId } },
          vehicleType: { connect: { id: vehicleTypeId } },
          pickupLat: dto.pickupLat,
          pickupLng: dto.pickupLng,
          pickupAddress: dto.pickupAddress,
          dropLat: dto.dropLat,
          dropLng: dto.dropLng,
          dropAddress: dto.dropAddress,
          packageType: dto.packageType,
          packageDescription: dto.packageDescription,
          packageWeightKg: dto.packageWeightKg,
          estimatedFare: this.withToll(fare.totalFare, tollAmount),
          tollAmount,
          baseFare: fare.baseFare,
          distanceCharge: fare.distanceCharge,
          timeCharge: fare.timeCharge,
          platformFee: fare.platformFee,
          taxAmount: fare.taxAmount,
          estimatedDistanceKm: fare.distanceKm,
          estimatedDurationMin: durationMin,
          paymentMethod: 'CASH',
          status: 'REQUESTED',
          paymentStatus: 'PENDING',
          idempotencyKey,
          discountAmount: promo?.discount ?? 0,
          ...(promo ? { coupon: { connect: { id: promo.coupon.id } } } : {}),
        },
        include: {
          customer: { include: { user: true } },
          vehicleType: true,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId: created.id,
          newStatus: 'REQUESTED',
          changedBy: customerId,
        },
      });

      return created;
    });

    const startOtp = randomInt(1000, 10000).toString();
    try {
      await this.redisService.client.set(
        `booking:${booking.id}:start_otp`,
        startOtp,
        'EX',
        86400,
      );
    } catch (err) {
      this.logger.warn(`Failed to store start OTP in Redis: ${err}`);
    }

    this.eventEmitter.emit(
      'booking.created',
      {
        ...booking,
        startOtp,
      },
    );

    return {
      ...booking,
      startOtp,
    };
  }

  /** The server prices the trip. The app's distance may raise it above the straight line, never below. */
  private async priceTrip(
    vehicleTypeId: string,
    trip: {
      pickupLat: number;
      pickupLng: number;
      dropLat: number;
      dropLng: number;
      estimatedDistanceKm?: number;
      estimatedDurationMin?: number;
    },
  ) {
    const distanceKm = Math.max(
      this.straightLineKm(trip.pickupLat, trip.pickupLng, trip.dropLat, trip.dropLng),
      trip.estimatedDistanceKm ?? 0,
    );
    const durationMin = Math.round(Math.max(trip.estimatedDurationMin ?? 0, (distanceKm / 24) * 60, 1));
    const fare = await this.pricingService.calculateEstimatedFare({
      vehicleTypeId,
      distanceKm: Math.round(distanceKm * 100) / 100,
      durationMin,
    });
    const type = this.tollService
      ? await this.prisma.vehicleType.findUnique({ where: { id: vehicleTypeId } })
      : null;
    const tollAmount = this.tollService
      ? await this.tollService.tollFor(
          type?.tollMultiplier ?? 0,
          { lat: trip.pickupLat, lng: trip.pickupLng },
          { lat: trip.dropLat, lng: trip.dropLng },
        )
      : 0;
    return { fare, durationMin, tollAmount };
  }

  private withToll(rideFare: number, tollAmount: number): number {
    return Math.round((rideFare + tollAmount) * 100) / 100;
  }

  /** What booking this trip would cost the customer, with an optional promo code. */
  async quote(userId: string, dto: QuoteBookingDto) {
    const { fare, tollAmount } = await this.priceTrip(dto.vehicleTypeId, dto);
    // Promo codes discount the ride only, never the toll.
    const promo = dto.couponCode
      ? await this.couponsService!.validateForUser(userId, dto.couponCode, fare.totalFare, dto.vehicleTypeId)
      : null;
    const discountAmount = promo?.discountAmount ?? 0;
    return {
      totalFare: this.withToll(fare.totalFare, tollAmount),
      tollAmount,
      discountAmount,
      payable: this.withToll(fare.totalFare - discountAmount, tollAmount),
      couponCode: promo?.code ?? null,
    };
  }

  async findById(id: string): Promise<unknown> {
    const booking = await this.bookingsRepo.findById(id);
    if (!booking) throw AppException.bookingNotFound();
    return booking;
  }

  /** What one particular user may see. The start OTP goes to the customer and staff only. */
  async findForUser(id: string, userId: string, role: string): Promise<unknown> {
    const booking = (await this.findById(id)) as any;
    const isStaff = role === Role.ADMIN || role === Role.SUPER_ADMIN;
    if (isStaff || booking.customer?.userId === userId) {
      const startOtp = await this.redisService.client
        .get(`booking:${booking.id}:start_otp`)
        .catch(() => null);
      return { ...booking, startOtp };
    }
    if (booking.driver?.userId === userId) return booking;
    const isOpenOffer =
      role === Role.DRIVER && !booking.driverId && ['REQUESTED', 'SEARCHING_DRIVER'].includes(booking.status);
    if (isOpenOffer) return { ...booking, customer: undefined };
    throw AppException.forbidden();
  }

  private straightLineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const rad = (d: number) => (d * Math.PI) / 180;
    const a =
      Math.sin(rad(lat2 - lat1) / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(a));
  }

  /** Compare-and-swap on status, so two concurrent requests cannot both apply. */
  private async moveStatus(tx: any, id: string, from: string, data: Record<string, unknown>) {
    const { count } = await tx.booking.updateMany({ where: { id, status: from }, data });
    if (count === 0) {
      throw new AppException('CONFLICT', 'Booking changed meanwhile. Please refresh.', HttpStatus.CONFLICT);
    }
    return tx.booking.findUnique({
      where: { id },
      include: { customer: { include: { user: true } }, driver: true, vehicleType: true },
    });
  }

  async findByBookingNumber(bookingNumber: string): Promise<unknown> {
    const booking = await this.bookingsRepo.findByBookingNumber(bookingNumber);
    if (!booking) throw AppException.bookingNotFound();
    return booking;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private buildWhereClause(
    query: BookingQueryDto | AdminBookingQueryDto,
    baseWhere: any = {},
  ): any {
    const where = { ...baseWhere };
    if (query.status && query.status !== 'ALL') {
      const s = query.status.toUpperCase();
      if (s === 'IN_TRANSIT') {
        where.status = {
          in: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'TRIP_STARTED'],
        };
      } else if (s === 'PENDING') {
        where.status = {
          in: ['REQUESTED', 'SEARCHING_DRIVER'],
        };
      } else if (s === 'COMPLETED' || s === 'TRIP_COMPLETED') {
        where.status = {
          in: ['COMPLETED', 'TRIP_COMPLETED'],
        };
      } else {
        where.status = query.status;
      }
    }
    if (query.from && query.to) {
      where.createdAt = { gte: new Date(query.from), lte: new Date(query.to) };
    } else if (query.from) {
      where.createdAt = { gte: new Date(query.from) };
    } else if (query.to) {
      where.createdAt = { lte: new Date(query.to) };
    }
    return where;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async getCustomerBookings(
    customerId: string,
    query: BookingQueryDto,
  ): Promise<PaginatedResponse<any>> {
    const customer = await this.prisma.customer.findFirst({
      where: { OR: [{ id: customerId }, { userId: customerId }] },
    });
    const effectiveCustomerId = customer ? customer.id : customerId;
    const where = this.buildWhereClause(query, { customerId: effectiveCustomerId });
    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.bookingsRepo.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.bookingsRepo.count({ where }),
    ]);

    return new PaginatedResponse(data, total, query.page, query.limit);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async getDriverBookings(
    driverId: string,
    query: BookingQueryDto,
  ): Promise<PaginatedResponse<any>> {
    const driver = await this.prisma.driver.findFirst({
      where: { OR: [{ id: driverId }, { userId: driverId }] },
    });
    const effectiveDriverId = driver ? driver.id : driverId;
    const where = this.buildWhereClause(query, { driverId: effectiveDriverId });
    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.bookingsRepo.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.bookingsRepo.count({ where }),
    ]);

    return new PaginatedResponse(data, total, query.page, query.limit);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async getAllBookings(query: AdminBookingQueryDto): Promise<PaginatedResponse<any>> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const baseWhere: any = {};
    if ('customerId' in query && query.customerId) baseWhere.customerId = query.customerId;
    if ('driverId' in query && query.driverId) baseWhere.driverId = query.driverId;
    if ('paymentStatus' in query && query.paymentStatus)
      baseWhere.paymentStatus = query.paymentStatus;
    if ('search' in query && query.search) {
      baseWhere.OR = [{ bookingNumber: { contains: query.search, mode: 'insensitive' } }];
    }
    const where = this.buildWhereClause(query, baseWhere);

    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.bookingsRepo.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.bookingsRepo.count({ where }),
    ]);

    return new PaginatedResponse(data, total, query.page, query.limit);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async transitionStatus(
    bookingId: string,
    targetStatus: string,
    changedBy: string,
    reason?: string,
    metadata?: any,
    extraData?: Record<string, any>,
  ): Promise<unknown> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    this.stateMachine.validateTransition(booking.status, targetStatus);

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.moveStatus(tx, booking.id, booking.status, {
        status: targetStatus as BookingStatus,
        ...(extraData || {}),
      });

      const isValidUuid =
        typeof changedBy === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(changedBy);

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          oldStatus: booking.status,
          newStatus: targetStatus as BookingStatus,
          changedBy: isValidUuid ? changedBy : null,
          reason,
          metadata: metadata || undefined,
        },
      });

      if (targetStatus === 'CANCELLED' && booking.driverId) {
        await tx.driver.updateMany({
          where: { id: booking.driverId },
          data: { isAvailable: true },
        });
      }

      return result;
    });

    this.eventEmitter.emit('booking.status', {
      bookingId,
      status: targetStatus,
      booking: updated,
    });

    return updated;
  }

  async assignDriver(bookingId: string, driverId: string, vehicleId: string): Promise<unknown> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    this.stateMachine.validateTransition(booking.status, 'DRIVER_ASSIGNED');

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'DRIVER_ASSIGNED',
          driverId,
          vehicleId,
          driverAssignedAt: new Date(),
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          oldStatus: booking.status,
          newStatus: 'DRIVER_ASSIGNED',
          changedBy: null,
          reason: 'Driver assigned',
        },
      });

      return result;
    });

    this.eventEmitter.emit(
      'booking.driver_assigned',
      new BookingDriverAssignedEvent(bookingId, driverId),
    );
    return updated;
  }

  async cancelBooking(
    bookingId: string,
    cancelledBy: string,
    cancelledByType: string,
    reason?: string,
  ): Promise<unknown> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    const isAdmin =
      cancelledByType === Role.ADMIN ||
      cancelledByType === Role.SUPER_ADMIN ||
      cancelledByType === 'SYSTEM';
    const isOwner =
      booking.customer?.userId === cancelledBy || booking.driver?.userId === cancelledBy;
    if (!isAdmin && !isOwner) throw AppException.forbidden();
    if (isAdmin) {
      // A delivered trip is already settled; cancelling it would also free its promo.
      if (['TRIP_COMPLETED', 'PAYMENT_PENDING', 'COMPLETED', 'CANCELLED'].includes(booking.status)) {
        throw AppException.bookingInvalidState(booking.status, 'CANCELLED');
      }
    } else if (!this.stateMachine.isCancellable(booking.status)) {
      throw AppException.bookingInvalidState(booking.status, 'CANCELLED');
    }

    let parsedCancelledBy: 'CUSTOMER' | 'DRIVER' | 'ADMIN' | 'SYSTEM' = 'SYSTEM';
    if (cancelledByType === Role.CUSTOMER) parsedCancelledBy = 'CUSTOMER';
    else if (cancelledByType === Role.DRIVER) parsedCancelledBy = 'DRIVER';
    else if (cancelledByType === Role.ADMIN || cancelledByType === Role.SUPER_ADMIN)
      parsedCancelledBy = 'ADMIN';

    if (parsedCancelledBy === 'DRIVER') {
      if (booking.status !== 'DRIVER_ARRIVED') {
        throw new AppException(
          'BAD_REQUEST',
          'Drivers can only cancel a trip after arriving at the pickup location.',
          400,
        );
      }
      const policy = await this.getWaitingPolicy(booking.vehicleTypeId);
      const arrivedAt = booking.driverArrivedAt ? new Date(booking.driverArrivedAt).getTime() : 0;
      if (!arrivedAt) {
        throw new AppException('BAD_REQUEST', 'Arrival timestamp not recorded yet.', 400);
      }
      const requiredMs = policy.freeLoadingMinutes * 60_000;
      const elapsedMs = Date.now() - arrivedAt;
      if (elapsedMs < requiredMs) {
        const remainingSec = Math.ceil((requiredMs - elapsedMs) / 1000);
        throw new AppException(
          'BAD_REQUEST',
          `Free waiting time (${policy.freeLoadingMinutes} min) has not completed yet. Wait ${remainingSec}s before cancelling.`,
          400,
        );
      }
    }

    const updated = await this.transitionStatus(
      bookingId,
      'CANCELLED',
      cancelledBy,
      reason,
      undefined,
      {
        cancelledBy: parsedCancelledBy,
        cancellationReason: reason,
      },
    );

    this.eventEmitter.emit(
      'booking.cancelled',
      new BookingCancelledEvent(bookingId, cancelledBy, reason),
    );
    return updated;
  }

  async expireStaleRequestedBookings(maxAgeSeconds = 300): Promise<number> {
    const cutoffDate = new Date(Date.now() - maxAgeSeconds * 1000);
    const staleBookings = await this.prisma.booking.findMany({
      where: {
        status: { in: ['REQUESTED', 'SEARCHING_DRIVER'] },
        createdAt: { lt: cutoffDate },
      },
      select: {
        id: true,
        bookingNumber: true,
        status: true,
      },
      take: 100,
    });

    if (staleBookings.length === 0) {
      return 0;
    }

    this.logger.log(
      `Found ${staleBookings.length} stale requested bookings to expire (older than ${maxAgeSeconds}s)`,
    );

    let expiredCount = 0;
    for (const b of staleBookings) {
      try {
        await this.cancelBooking(
          b.id,
          'SYSTEM',
          'SYSTEM',
          'Dispatch timed out: No delivery partner accepted within dispatch window',
        );
        expiredCount++;
        this.logger.log(`Auto-expired stale booking ${b.bookingNumber} (${b.id})`);
      } catch (err) {
        this.logger.error(`Failed to auto-expire booking ${b.id}:`, err);
      }
    }

    return expiredCount;
  }

  async driverAcceptBooking(bookingId: string, userId: string): Promise<unknown> {
    const driver = await this.prisma.driver.findUnique({
      where: { userId },
      include: { vehicle: true },
    });
    if (!driver || !driver.vehicle) {
      throw new AppException('BAD_REQUEST', 'Driver must have a registered vehicle to accept orders', 400);
    }
    if (driver.kycStatus !== 'APPROVED') {
      throw new AppException('FORBIDDEN', 'Your documents are not approved yet', 403);
    }
    if (!driver.isAvailable || driver.status !== 'ONLINE') {
      throw new AppException('BAD_REQUEST', 'Driver is not available to accept orders', 400);
    }

    // Check if driver already has an active trip in progress
    const activeBooking = await this.prisma.booking.findFirst({
      where: {
        driverId: driver.id,
        status: { in: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'TRIP_STARTED'] },
      },
    });
    if (activeBooking) {
      throw new AppException('CONFLICT', 'Driver already has an active delivery in progress', HttpStatus.CONFLICT);
    }

    // Atomic assignment with database transaction using Compare-And-Swap (CAS)
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({
        where: { id: bookingId },
      });
      if (!current) {
        throw new AppException('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
      }

      // Concurrency check: If already assigned or not in requestable state, reject with 409
      if (current.driverId != null || (current.status !== 'REQUESTED' && current.status !== 'SEARCHING_DRIVER')) {
        throw new AppException(
          'BOOKING_ALREADY_ACCEPTED',
          'This ride was already accepted by another driver',
          HttpStatus.CONFLICT,
        );
      }

      // Atomic Compare-And-Swap: guarantees only one driver can update the record
      const casResult = await tx.booking.updateMany({
        where: {
          id: bookingId,
          driverId: null,
          status: { in: ['REQUESTED', 'SEARCHING_DRIVER'] },
        },
        data: {
          status: 'DRIVER_ARRIVING',
          driverId: driver.id,
          vehicleId: driver.vehicle!.id,
          driverAssignedAt: new Date(),
        },
      });

      if (casResult.count === 0) {
        throw new AppException(
          'BOOKING_ALREADY_ACCEPTED',
          'This ride was already accepted by another driver',
          HttpStatus.CONFLICT,
        );
      }

      await tx.driver.update({
        where: { id: driver.id },
        data: { isAvailable: false },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          oldStatus: current.status,
          newStatus: 'DRIVER_ARRIVING',
          changedBy: userId,
          reason: 'Driver accepted order',
        },
      });

      return tx.booking.findUnique({
        where: { id: bookingId },
        include: {
          customer: { include: { user: true } },
          vehicleType: true,
        },
      });
    });

    // 1. Emit status change for customer tracking
    this.eventEmitter.emit('booking.status', {
      bookingId,
      status: 'DRIVER_ARRIVING',
      booking: updated,
    });

    // 2. Emit assignment to broadcast booking:taken to all other drivers
    this.eventEmitter.emit('booking.assigned', {
      bookingId,
      assignedDriverId: driver.id,
      status: 'DRIVER_ARRIVING',
    });

    return updated;
  }

  async driverArrived(bookingId: string, userId: string): Promise<unknown> {
    const driver = await this.prisma.driver.findUnique({ where: { userId } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    if (!booking) throw new AppException('NOT_FOUND', 'Booking not found', 404);
    if (!driver || booking.driverId !== driver.id) {
      throw AppException.forbidden();
    }

    const updated = await this.transitionStatus(
      bookingId,
      'DRIVER_ARRIVED',
      userId,
      'Driver arrived at pickup',
      undefined,
      { driverArrivedAt: new Date() },
    );
    const policy = await this.getWaitingPolicy(booking.vehicleTypeId);
    return {
      ...(updated as Record<string, unknown>),
      freeLoadingMinutes: policy.freeLoadingMinutes,
      freeUnloadingMinutes: policy.freeUnloadingMinutes,
      waitingChargePerMin: policy.waitingChargePerMin,
    };
  }

  private async getWaitingPolicy(vehicleTypeId?: string): Promise<{
    freeLoadingMinutes: number;
    freeUnloadingMinutes: number;
    waitingChargePerMin: number;
  }> {
    if (vehicleTypeId) {
      const rule = await this.prisma.pricingRule.findFirst({
        where: { vehicleTypeId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });
      if (rule) {
        return {
          freeLoadingMinutes: rule.freeLoadingMinutes,
          freeUnloadingMinutes: rule.freeUnloadingMinutes,
          waitingChargePerMin: rule.waitingChargePerMin,
        };
      }
    }
    return {
      freeLoadingMinutes: 15,
      freeUnloadingMinutes: 15,
      waitingChargePerMin: 2,
    };
  }

  async startTrip(bookingId: string, userId: string, otp?: string): Promise<unknown> {
    const driver = await this.prisma.driver.findUnique({ where: { userId } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    if (!booking) throw new AppException('NOT_FOUND', 'Booking not found', 404);
    if (!driver || booking.driverId !== driver.id) {
      throw AppException.forbidden();
    }

    if (!otp || typeof otp !== 'string' || !otp.trim()) {
      throw new AppException('BAD_REQUEST', 'Start trip OTP is required to start the delivery', 400);
    }

    // Verify OTP against Redis key
    let cachedOtp: string | null = null;
    try {
      cachedOtp = await this.redisService.client.get(`booking:${bookingId}:start_otp`);
    } catch (_) {
      // Redis fallback
    }

    if (!cachedOtp) {
      throw new AppException('BAD_REQUEST', 'Trip start OTP has expired or was not generated. Please request a new OTP.', 400);
    }

    const attemptsKey = `booking:${bookingId}:otp_attempts`;
    const attempts = await this.redisService.client.incr(attemptsKey);
    if (attempts === 1) await this.redisService.client.expire(attemptsKey, 900);
    if (attempts > 5) {
      throw new AppException('ERROR', 'Too many wrong OTPs. Try again in 15 minutes.', 429);
    }

    if (otp.trim() !== cachedOtp.trim()) {
      throw new AppException('BAD_REQUEST', 'Invalid start trip OTP provided. Please verify with customer.', 400);
    }

    this.stateMachine.validateTransition(booking.status, 'TRIP_STARTED');

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.moveStatus(tx, booking.id, booking.status, {
        status: 'TRIP_STARTED',
        tripStartedAt: new Date(),
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          oldStatus: booking.status,
          newStatus: 'TRIP_STARTED',
          changedBy: userId,
        },
      });

      return result;
    });

    // Consumed once the trip has really started.
    await this.redisService.client.del(`booking:${bookingId}:start_otp`).catch(() => undefined);

    this.eventEmitter.emit('booking.trip_started', new BookingTripStartedEvent(bookingId));
    this.eventEmitter.emit('booking.status', {
      bookingId,
      status: 'TRIP_STARTED',
      booking: updated,
    });
    return updated;
  }

  async completeTrip(
    bookingId: string,
    userId: string,
    actualDistanceKm: number = 5.0,
    actualDurationMin: number = 15,
  ): Promise<unknown> {
    const driver = await this.prisma.driver.findUnique({ where: { userId } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const booking = (await this.findById(bookingId)) as any;
    if (!booking) throw new AppException('NOT_FOUND', 'Booking not found', 404);
    if (!driver || booking.driverId !== driver.id) {
      throw AppException.forbidden();
    }
    const resolvedDriverId = driver.id;

    this.stateMachine.validateTransition(booking.status, 'TRIP_COMPLETED');
    if (!booking.proofPhoto) {
      throw new AppException('PROOF_REQUIRED', 'Add a delivery photo before completing.', 400);
    }

    const policy = await this.getWaitingPolicy(booking.vehicleTypeId);
    let waitingCharge = 0;
    if (booking.driverArrivedAt && booking.tripStartedAt) {
      const waitMin =
        (new Date(booking.tripStartedAt).getTime() - new Date(booking.driverArrivedAt).getTime()) /
        60_000;
      const overageMin = Math.max(0, Math.floor(waitMin - policy.freeLoadingMinutes));
      waitingCharge = Math.round(overageMin * policy.waitingChargePerMin * 100) / 100;
    }

    const baseTotal = booking.estimatedFare || (actualDistanceKm * 15 + actualDurationMin * 2);
    const finalFare = Math.round((baseTotal + waitingCharge) * 100) / 100;
    const resolvedPaymentStatus = booking.paymentStatus === 'SUCCESS' ? 'SUCCESS' : 'PENDING';

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.moveStatus(tx, booking.id, booking.status, {
        status: 'TRIP_COMPLETED',
        tripCompletedAt: new Date(),
        actualDistanceKm,
        actualDurationMin: Math.round(actualDurationMin),
        timeCharge: (booking.timeCharge || 0) + waitingCharge,
        finalFare,
        paymentStatus: resolvedPaymentStatus,
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          oldStatus: booking.status,
          newStatus: 'TRIP_COMPLETED',
          changedBy: userId,
        },
      });

      if (resolvedDriverId) {
        await tx.driver.update({
          where: { id: resolvedDriverId },
          data: {
            totalTrips: { increment: 1 },
            isAvailable: true,
          },
        });

        // Cash: the driver already holds the fare, so they owe the 15% commission.
        // Otherwise the platform holds it and owes the driver the other 85%.
        const commissionPercent = PLATFORM_COMMISSION_PERCENT;
        const isCash = !booking.paymentMethod || booking.paymentMethod === 'CASH';
        const commission = platformCommission(finalFare, booking.tollAmount || 0);
        const driverEarning = Math.round((finalFare - commission) * 100) / 100;
        const walletDelta = isCash ? -commission : driverEarning;

        let wallet = await tx.driverWallet.findUnique({ where: { driverId: resolvedDriverId } });
        if (!wallet) {
          wallet = await tx.driverWallet.create({
            data: { driverId: resolvedDriverId, balance: 0, totalEarned: 0, totalWithdrawn: 0 },
          });
        }

        const updatedWallet = await tx.driverWallet.update({
          where: { id: wallet.id },
          data: {
            balance: { increment: walletDelta },
            totalEarned: { increment: driverEarning },
          },
        });

        await tx.walletTransaction.create({
          data: {
            walletId: wallet.id,
            type: isCash ? 'PLATFORM_COMMISSION' : 'TRIP_EARNING',
            amount: walletDelta,
            balanceAfter: updatedWallet.balance,
            description: isCash
              ? `${commissionPercent}% commission on cash trip - #${booking.bookingNumber}`
              : `Trip Earning (after ${commissionPercent}% platform commission) - #${booking.bookingNumber}`,
            referenceId: bookingId,
          },
        });

        // The customer pays less in cash on a promo trip; credit the driver the difference.
        const discount = Math.min(booking.discountAmount || 0, finalFare);
        if (isCash && discount > 0) {
          const credited = await tx.driverWallet.update({
            where: { id: wallet.id },
            data: { balance: { increment: discount } },
          });
          await tx.walletTransaction.create({
            data: {
              walletId: wallet.id,
              type: 'ADJUSTMENT',
              amount: discount,
              balanceAfter: credited.balance,
              description: `Promo discount paid by Raftar Gaddi - #${booking.bookingNumber}`,
              referenceId: bookingId,
              idempotencyKey: `promo:${bookingId}`,
            },
          });
        }
      }

      return result;
    });

    this.eventEmitter.emit(
      'booking.trip_completed',
      new BookingTripCompletedEvent(bookingId, finalFare),
    );
    this.eventEmitter.emit('booking.status', {
      bookingId,
      status: 'TRIP_COMPLETED',
      booking: updated,
    });
    return updated;
  }

  async simulateOrder(userId: string): Promise<unknown> {
    if (process.env.NODE_ENV === 'production') throw AppException.forbidden();
    const driver = await this.prisma.driver.findUnique({
      where: { userId },
      include: { vehicle: { include: { vehicleType: true } } },
    });
    if (!driver || !driver.vehicle) {
      throw new AppException('BAD_REQUEST', 'Driver must have a registered vehicle to receive orders', 400);
    }

    let customer = await this.prisma.customer.findFirst({
      include: { user: true },
    });
    if (!customer) {
      let demoCustomerUser = await this.prisma.user.findFirst({
        where: { role: 'CUSTOMER' },
      });
      if (!demoCustomerUser) {
        demoCustomerUser = await this.prisma.user.create({
          data: {
            phone: '+919876500001',
            name: 'Priya Sharma',
            role: 'CUSTOMER',
            isVerified: true,
          },
        });
      }
      customer = await this.prisma.customer.create({
        data: {
          userId: demoCustomerUser.id,
          address: 'Connaught Place, New Delhi',
        },
        include: { user: true },
      });
    }

    const is2W = driver.vehicle.vehicleType?.name?.includes('2-Wheeler') ?? false;

    const bookingNumber = this.generateBookingNumber();
    const pickupLocations = [
      'Connaught Place, Inner Circle, New Delhi',
      'Karol Bagh Market, New Delhi',
      'Lajpat Nagar Central Market, New Delhi',
      'Chandni Chowk, Old Delhi',
    ];
    const dropLocations = [
      'Noida Sector 18, Commercial Belt',
      'Cyber City, DLF Phase 2, Gurugram',
      'Indirapuram, Ghaziabad',
      'Saket District Centre, South Delhi',
    ];

    const pickup = pickupLocations[Math.floor(Math.random() * pickupLocations.length)];
    const drop = dropLocations[Math.floor(Math.random() * dropLocations.length)];

    const booking = await this.prisma.booking.create({
      data: {
        bookingNumber,
        customerId: customer.id,
        vehicleTypeId: driver.vehicle.vehicleTypeId,
        pickupAddress: pickup,
        pickupLat: 28.6315,
        pickupLng: 77.2167,
        dropAddress: drop,
        dropLat: 28.5700,
        dropLng: 77.3200,
        packageType: is2W ? 'Parcel & Documents' : 'Commercial Cargo',
        packageDescription: is2W ? 'Electronic components & urgent documents' : 'Wholesale FMCG boxes (packed)',
        packageWeightKg: is2W ? 4.5 : 350.0,
        estimatedDistanceKm: 8.5,
        estimatedDurationMin: 25,
        estimatedFare: is2W ? 180.0 : 650.0,
        finalFare: is2W ? 180.0 : 650.0,
        status: 'REQUESTED',
        paymentMethod: 'CASH',
        paymentStatus: 'PENDING',
      },
      include: {
        customer: { include: { user: true } },
        vehicleType: true,
      },
    });

    const startOtp = randomInt(1000, 10000).toString();
    try {
      await this.redisService.client.set(
        `booking:${booking.id}:start_otp`,
        startOtp,
        'EX',
        86400,
      );
    } catch (_) {}

    this.eventEmitter.emit('booking.created', {
      ...booking,
      startOtp,
    });

    return {
      ...booking,
      startOtp,
    };
  }

  async getBookingStats(): Promise<Record<string, number>> {
    const stats = await this.prisma.booking.groupBy({
      by: ['status'],
      _count: {
        id: true,
      },
    });

    return stats.reduce(
      (acc, curr) => {
        acc[curr.status] = curr._count.id;
        return acc;
      },
      {} as Record<string, number>,
    );
  }
}
