import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { App, applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private firebaseApp: App | null = null;

  onModuleInit() {
    this.initializeFirebase();
  }

  private initializeFirebase(): void {
    const existing = getApps();
    if (existing.length > 0) {
      this.firebaseApp = existing[0];
      return;
    }

    const projectId = process.env.FCM_PROJECT_ID?.trim();
    const clientEmail = process.env.FCM_CLIENT_EMAIL?.trim();
    const privateKey = process.env.FCM_PRIVATE_KEY?.trim()?.replace(/\\n/g, '\n');

    if (projectId && clientEmail && privateKey) {
      try {
        this.firebaseApp = initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        });
        this.logger.log(`Firebase Admin SDK initialized for project ${projectId}`);
        return;
      } catch (err) {
        this.logger.warn(`Failed to initialize Firebase Admin with cert: ${err}`);
      }
    }

    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      try {
        this.firebaseApp = initializeApp({
          credential: applicationDefault(),
          projectId: projectId || 'raftar-gaddi',
        });
        this.logger.log('Firebase Admin SDK initialized with Application Default Credentials');
        return;
      } catch (err) {
        this.logger.warn(`Failed to initialize Firebase Admin with ADC: ${err}`);
      }
    }

    this.logger.warn(
      'Firebase Admin SDK credentials not configured (FCM_PROJECT_ID / FCM_CLIENT_EMAIL / FCM_PRIVATE_KEY). Running in mock FCM mode.',
    );
  }

  get isConfigured(): boolean {
    return this.firebaseApp !== null;
  }

  async verifyIdToken(idToken: string): Promise<DecodedIdToken | null> {
    if (!this.firebaseApp) return null;
    return getAuth(this.firebaseApp).verifyIdToken(idToken);
  }

  async sendPush(
    fcmToken: string,
    title: string,
    body: string,
    data?: Record<string, any>,
  ): Promise<boolean> {
    if (!fcmToken) return false;

    if (!this.firebaseApp) {
      this.logger.log(`[MOCK FCM] Sending push to ${fcmToken}: ${title} - ${body}`);
      if (data) {
        this.logger.log(`[MOCK FCM] Data payload: ${JSON.stringify(data)}`);
      }
      return true;
    }

    try {
      const stringData: Record<string, string> = {};
      if (data) {
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined && v !== null) {
            stringData[k] = typeof v === 'string' ? v : JSON.stringify(v);
          }
        }
      }

      const messageId = await getMessaging(this.firebaseApp).send({
        token: fcmToken,
        notification: { title, body },
        data: stringData,
        android: {
          priority: 'high',
          notification: {
            channelId: 'raftargadi_alerts',
            sound: 'default',
          },
        },
        apns: {
          payload: {
            aps: { sound: 'default' },
          },
        },
      });
      this.logger.log(`FCM push sent (${messageId}) to token ${fcmToken.slice(0, 12)}...`);
      return true;
    } catch (error) {
      this.logger.error(`FCM sendPush failed: ${error}`);
      return false;
    }
  }
}
