import { Injectable, Logger } from '@nestjs/common';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { FcmService } from './fcm.service';
import { UsersService } from '../../users/services/users.service';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly notificationsRepo: NotificationsRepository,
    private readonly fcmService: FcmService,
    private readonly usersService: UsersService,
    @InjectQueue('notification-queue') private readonly notificationQueue: Queue,
  ) {}

  async registerFcmToken(userId: string, token: string): Promise<void> {
    await this.usersService.updateFcmToken(userId, token);
    this.logger.log(`Updated FCM token for user ${userId}`);
  }

  async sendPushNotification(userId: string, title: string, body: string, metadata?: object) {
    const notification = await this.notificationsRepo.create({
      userId,
      title,
      body,
      channel: 'PUSH',
      metadata: metadata ? JSON.parse(JSON.stringify(metadata)) : undefined,
    });

    try {
      const user = await this.usersService.findById(userId);
      if (user?.fcmToken) {
        await this.fcmService.sendPush(user.fcmToken, title, body, metadata as Record<string, any>);
      }
    } catch (err) {
      this.logger.warn(`Direct FCM dispatch failed for user ${userId}: ${err}`);
    }

    await this.notificationQueue.add('send-push', {
      userId,
      title,
      body,
      metadata,
    });

    return notification;
  }

  async sendSms(userId: string, message: string) {
    const notification = await this.notificationsRepo.create({
      userId,
      title: 'SMS',
      body: message,
      channel: 'SMS',
    });

    this.logger.log(`Sending SMS to user ${userId}: ${message}`);
    return notification;
  }

  async sendEmail(userId: string, subject: string, body: string) {
    const notification = await this.notificationsRepo.create({
      userId,
      title: subject,
      body,
      channel: 'EMAIL',
    });

    this.logger.log(`Sending Email to user ${userId}: ${subject}`);
    return notification;
  }

  async getMyNotifications(userId: string, query: PaginationDto) {
    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.notificationsRepo.findByUserId(userId, skip, query.limit),
      this.notificationsRepo.countByUserId(userId),
    ]);

    return {
      items,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async markAsRead(notificationId: string, userId: string) {
    await this.notificationsRepo.markAsRead(notificationId, userId);
  }

  async markAllAsRead(userId: string) {
    await this.notificationsRepo.markAllAsRead(userId);
  }

  async getUnreadCount(userId: string) {
    return this.notificationsRepo.getUnreadCount(userId);
  }
}
