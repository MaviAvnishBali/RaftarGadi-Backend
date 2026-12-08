import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '@database/prisma.service';
import { NotificationsService } from '../services/notifications.service';
import { driverShare } from '../../../common/commission';

@Injectable()
export class BookingNotificationListener {
  private readonly logger = new Logger(BookingNotificationListener.name);

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly prisma: PrismaService,
  ) {}

  @OnEvent('booking.created')
  async handleBookingCreated(payload: any): Promise<void> {
    try {
      const bookingId = payload?.id ?? payload?.bookingId;
      if (!bookingId) return;

      const booking = await this.prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          customer: { select: { userId: true } },
        },
      });
      if (!booking) return;

      // 1. Notify customer that booking search started
      if (booking.customer?.userId) {
        await this.notificationsService.sendPushNotification(
          booking.customer.userId,
          'Booking Confirmed',
          `Order ${booking.bookingNumber}: Searching for nearby drivers.`,
          { type: 'BOOKING_CREATED', bookingId: booking.id },
        );
      }

      // 2. Notify online drivers with a registered FCM token
      const onlineDrivers = await this.prisma.driver.findMany({
        where: {
          status: 'ONLINE',
          isAvailable: true,
          vehicle: { vehicleTypeId: booking.vehicleTypeId },
          user: { fcmToken: { not: null } },
        },
        select: { userId: true },
        take: 15,
      });

      const earning = Math.round(driverShare(booking.estimatedFare ?? 0, booking.tollAmount ?? 0));
      await Promise.allSettled(
        onlineDrivers.map((d) =>
          this.notificationsService.sendPushNotification(
            d.userId,
            `New Order • You earn ₹${earning}`,
            `${booking.pickupAddress} → ${booking.dropAddress}`,
            { type: 'NEW_BOOKING_REQUEST', bookingId: booking.id },
          ),
        ),
      );
    } catch (err) {
      this.logger.warn(`Failed to dispatch booking.created notifications: ${err}`);
    }
  }

  @OnEvent('booking.status')
  async handleBookingStatus(payload: any): Promise<void> {
    try {
      const bookingId = payload?.bookingId ?? payload?.booking?.id;
      const status = (payload?.status ?? payload?.booking?.status ?? '').toString().toUpperCase();
      if (!bookingId || !status) return;

      const booking = await this.prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          customer: { select: { userId: true } },
          driver: {
            select: {
              userId: true,
              user: { select: { name: true } },
            },
          },
        },
      });
      if (!booking?.customer?.userId) return;

      const driverName = booking.driver?.user?.name || 'Your driver';
      const num = booking.bookingNumber;

      let title: string | null = null;
      let body: string | null = null;

      switch (status) {
        case 'DRIVER_ASSIGNED':
        case 'DRIVER_ARRIVING':
          title = 'Driver Assigned!';
          body = `${driverName} is on the way to your pickup location (${num}).`;
          break;
        case 'DRIVER_ARRIVED':
          title = 'Driver Arrived at Pickup';
          body = `${driverName} has arrived at the pickup point for ${num}.`;
          break;
        case 'TRIP_STARTED':
          title = 'Trip Started';
          body = `Your goods for ${num} are now in transit.`;
          break;
        case 'TRIP_COMPLETED':
        case 'COMPLETED':
          title = 'Delivery Completed!';
          body = `Order ${num} has been delivered. Amount to pay: ₹${Math.max(0, (booking.finalFare ?? booking.estimatedFare ?? 0) - (booking.discountAmount ?? 0))}.`;
          break;
        case 'CANCELLED':
          title = 'Booking Cancelled';
          body = `Order ${num} has been cancelled.`;
          break;
      }

      if (title && body) {
        await this.notificationsService.sendPushNotification(
          booking.customer.userId,
          title,
          body,
          { type: 'BOOKING_STATUS', bookingId, status },
        );
      }

      if (status === 'CANCELLED' && booking.driver?.userId) {
        await this.notificationsService.sendPushNotification(
          booking.driver.userId,
          'Booking Cancelled',
          `Order ${num} was cancelled.`,
          { type: 'BOOKING_CANCELLED', bookingId, status },
        );
      }
    } catch (err) {
      this.logger.warn(`Failed to dispatch booking.status notification: ${err}`);
    }
  }
}
