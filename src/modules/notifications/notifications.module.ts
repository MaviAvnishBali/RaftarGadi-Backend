import { Module } from '@nestjs/common';
import { NotificationsController } from './controllers/notifications.controller';
import { NotificationsService } from './services/notifications.service';
import { NotificationsRepository } from './repositories/notifications.repository';
import { FcmService } from './services/fcm.service';
import { BookingNotificationListener } from './listeners/booking-notification.listener';
import { BullModule } from '@nestjs/bullmq';
import { UsersModule } from '../users/users.module';
import { PrismaService } from '@database/prisma.service';

@Module({
  imports: [
    UsersModule,
    BullModule.registerQueue({
      name: 'notification-queue',
    }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsRepository,
    FcmService,
    BookingNotificationListener,
    PrismaService,
  ],
  exports: [NotificationsService, FcmService],
})
export class NotificationsModule {}
