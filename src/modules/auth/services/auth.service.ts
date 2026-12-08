import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OAuth2Client } from 'google-auth-library';
import * as https from 'https';
import { UsersService } from '../../users/services/users.service';
import { FcmService } from '../../notifications/services/fcm.service';
import { RedisService } from '@config/redis.service';
import { AppConfigService } from '@config/config.service';
import { PrismaService } from '@database/prisma.service';
import { AppException } from '@common/exceptions';
import { SmsService } from './sms.service';
import { AuthTokens } from '../interfaces/auth-tokens.interface';
import { Role } from '@common/enums';
import * as crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleOAuthClient = new OAuth2Client();

  constructor(
    private readonly usersService: UsersService,
    private readonly fcmService: FcmService,
    private readonly jwtService: JwtService,
    private readonly redisService: RedisService,
    private readonly configService: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly smsService: SmsService,
  ) {}

  async sendOtp(phone: string): Promise<{ message: string }> {
    const otpLength = this.configService.otpLength || 6;
    const otp = this.generateRandomOtp(otpLength);
    const otpKey = `otp:${phone}`;
    const attemptsKey = `otp_attempts:${phone}`;
    const ttl = this.configService.otpExpiry || 300;

    // Per-phone send limit: each SMS costs money, and IP limits do not stop rotation.
    const sendsKey = `otp_sends:${phone}`;
    const sends = await this.redisService.incr(sendsKey);
    if (sends === 1) await this.redisService.expire(sendsKey, 900);
    if (sends > 5) {
      throw new AppException('ERROR', 'Too many OTP requests. Try again in 15 minutes.', 429);
    }

    if (this.smsService.usesTwilio(phone)) {
      await this.smsService.sendCode(phone);
      return { message: 'OTP sent successfully' };
    }

    // The attempt counter is not reset here: resending must not buy more guesses.
    await this.redisService.set(otpKey, otp, ttl);

    if (process.env.NODE_ENV !== 'production') {
      this.logger.log(`Development Mode - OTP for ${phone}: ${otp}`);
    }

    return { message: 'OTP sent successfully' };
  }

  async verifyOtp(
    phone: string,
    otp: string,
    role: Role,
    deviceInfo?: string,
    ip?: string,
  ): Promise<AuthTokens> {
    await this.consumeOtp(phone, otp);

    const user = await this.usersService.findOrCreateByPhone(phone, role);
    if (user.isActive === false) throw new AppException('ERROR', 'Account is deactivated', 403);

    const accessToken = this.generateAccessToken(user);
    const refreshToken = await this.generateRefreshToken(user.id, deviceInfo, ip);

    return {
      accessToken,
      refreshToken,
      expiresIn: 3600,
      user: {
        id: user.id,
        phone: user.phone,
        role: user.role,
        fullName: user.name || 'Raftar User',
        isPhoneVerified: true,
      },
    };
  }

  /** Checks a one-time code and uses it up. */
  private async consumeOtp(phone: string, otp: string): Promise<void> {
    const otpKey = `otp:${phone}`;
    const attemptsKey = `otp_attempts:${phone}`;
    const maxAttempts = this.configService.otpMaxAttempts || 3;

    const attemptsStr = await this.redisService.get(attemptsKey);
    const attempts = parseInt(attemptsStr || '0', 10);

    if (attempts >= maxAttempts) {
      throw new AppException('ERROR', 'Max OTP attempts reached. Try again later.', 429);
    }

    const isDevBypass =
      process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_OTP === 'true' && otp === '123456';

    if (!isDevBypass) {
      let valid: boolean;
      if (this.smsService.usesTwilio(phone)) {
        valid = await this.smsService.checkCode(phone, otp);
      } else {
        const storedOtp = await this.redisService.get(otpKey);
        if (!storedOtp) {
          throw new AppException('ERROR', 'OTP expired or invalid', 400);
        }
        valid = storedOtp === otp;
      }

      if (!valid) {
        await this.redisService.set(attemptsKey, (attempts + 1).toString(), 300);
        throw new AppException('ERROR', 'Invalid OTP', 400);
      }
    }

    await this.redisService.del(otpKey);
    await this.redisService.del(attemptsKey);
  }

  /** Gives a Google sign-in account a verified phone number, so drivers can reach the customer. */
  async addPhone(userId: string, phone: string, otp: string): Promise<{ phone: string }> {
    const user = await this.usersService.findById(userId);
    if (!user || !user.phone.startsWith('g_')) {
      throw new AppException('BAD_REQUEST', 'This account already has a phone number.', 400);
    }
    await this.consumeOtp(phone, otp);
    // Checked after the OTP so that only the number's owner learns it is taken.
    if (await this.usersService.findByPhone(phone)) {
      throw AppException.conflict('This number is already used by another account.');
    }
    await this.usersService.setPhone(userId, phone);
    return { phone };
  }

  async googleLogin(
    idToken: string,
    role: Role = Role.CUSTOMER,
    deviceInfo?: string,
    ip?: string,
  ): Promise<AuthTokens> {
    let email: string | undefined;
    let name: string | undefined;
    let avatarUrl: string | undefined;

    if (this.fcmService.isConfigured) {
      try {
        const decoded = await this.fcmService.verifyIdToken(idToken);
        if (decoded?.email) {
          email = decoded.email;
          name = decoded.name;
          avatarUrl = decoded.picture;
        }
      } catch (err) {
        this.logger.debug(`Firebase verifyIdToken failed, falling back to Google OAuth2Client: ${err}`);
      }
    }

    if (!email) {
      try {
        const fbPayload = await this.verifyFirebaseTokenViaPublicCerts(idToken);
        if (fbPayload?.email) {
          email = fbPayload.email;
          name = fbPayload.name;
          avatarUrl = fbPayload.picture;
        }
      } catch (err) {
        this.logger.debug(`Firebase public-cert verification skipped: ${err}`);
      }
    }

    if (!email) {
      try {
        const audience = (process.env.GOOGLE_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (audience.length === 0) throw new Error('GOOGLE_CLIENT_IDS is not configured');
        const ticket = await this.googleOAuthClient.verifyIdToken({ idToken, audience });
        const payload = ticket.getPayload();
        email = payload?.email;
        name = payload?.name;
        avatarUrl = payload?.picture;
      } catch (err) {
        this.logger.warn(`Google ID token verification failed: ${err}`);
        throw new AppException('ERROR', 'Invalid Google ID token', 401);
      }
    }

    if (!email) {
      throw new AppException('ERROR', 'Google account email not available', 400);
    }

    const user = await this.usersService.findOrCreateByGoogle({
      email,
      name,
      avatarUrl,
      role,
    });
    if (user.isActive === false) throw new AppException('ERROR', 'Account is deactivated', 403);

    const accessToken = this.generateAccessToken(user);
    const refreshToken = await this.generateRefreshToken(user.id, deviceInfo, ip);

    return {
      accessToken,
      refreshToken,
      expiresIn: 3600,
      user: {
        id: user.id,
        phone: user.phone,
        role: user.role,
        fullName: user.name || 'Raftar User',
        isPhoneVerified: user.isVerified,
      },
    };
  }

  async refreshTokens(refreshToken: string, deviceInfo?: string, ip?: string): Promise<AuthTokens> {
    const { tokenData, user } = await this.validateRefreshToken(refreshToken);

    await this.prisma.refreshToken.delete({ where: { id: tokenData.id } });
    if (user.isActive === false) throw new AppException('ERROR', 'Account is deactivated', 403);

    const newAccessToken = this.generateAccessToken(user);
    const newRefreshToken = await this.generateRefreshToken(user.id, deviceInfo, ip);

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      expiresIn: 3600,
      user: {
        id: user.id,
        phone: user.phone,
        role: user.role,
        fullName: user.name || 'Raftar User',
        isPhoneVerified: true,
      },
    };
  }

  async logout(userId: string, refreshToken: string): Promise<void> {
    const tokenHash = this.hashToken(refreshToken);
    await this.prisma.refreshToken.deleteMany({
      where: { userId, tokenHash: tokenHash },
    });
    await this.cleanupDriverOnLogout(userId);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.prisma.refreshToken.deleteMany({
      where: { userId },
    });
    await this.cleanupDriverOnLogout(userId);
  }

  private async cleanupDriverOnLogout(userId: string): Promise<void> {
    try {
      if (!this.prisma?.driver) return;
      const driver = await this.prisma.driver.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (driver) {
        await this.prisma.driver.updateMany({
          where: { id: driver.id, status: { not: 'SUSPENDED' } },
          data: { status: 'OFFLINE', isAvailable: false },
        });
        const client = this.redisService.client;
        await client.zrem('drivers:online', driver.id);
        await client.del(`driver:location:${driver.id}`);
        this.logger.log(`Driver ${driver.id} automatically marked OFFLINE on logout`);
      }
    } catch (err) {
      this.logger.error(`Error cleaning up driver on logout: ${err}`);
    }
  }

  private generateAccessToken(user: any): string {
    const payload = { sub: user.id, role: user.role, phone: user.phone };
    return this.jwtService.sign(payload);
  }

  private async generateRefreshToken(
    userId: string,
    deviceInfo?: string,
    ip?: string,
  ): Promise<string> {
    const token = uuidv4();
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await this.prisma.refreshToken.create({
      data: {
        tokenHash,
        userId,
        deviceInfo,
        ipAddress: ip,
        expiresAt,
      },
    });

    return token;
  }

  private async validateRefreshToken(token: string) {
    const tokenHash = this.hashToken(token);

    const tokenData = await this.prisma.refreshToken.findFirst({
      where: { tokenHash },
      include: { user: true },
    });

    if (!tokenData) {
      throw new AppException('ERROR', 'Invalid refresh token', 401);
    }

    if (tokenData.expiresAt < new Date()) {
      await this.prisma.refreshToken.delete({ where: { id: tokenData.id } });
      throw new AppException('ERROR', 'Refresh token expired', 401);
    }

    return { tokenData, user: tokenData.user };
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private firebaseCertCache: { certs: Record<string, string>; expiresAt: number } | null = null;

  private fetchFirebasePublicCerts(): Promise<Record<string, string>> {
    if (this.firebaseCertCache && Date.now() < this.firebaseCertCache.expiresAt) {
      return Promise.resolve(this.firebaseCertCache.certs);
    }
    return new Promise((resolve, reject) => {
      const req = https.get(
        'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
        { family: 4, timeout: 8000 },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            try {
              const certs = JSON.parse(body) as Record<string, string>;
              this.firebaseCertCache = {
                certs,
                expiresAt: Date.now() + 3600 * 1000,
              };
              resolve(certs);
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('Timeout fetching Firebase public certs'));
      });
    });
  }

  private async verifyFirebaseTokenViaPublicCerts(
    idToken: string,
  ): Promise<{ email?: string; name?: string; picture?: string } | null> {
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;

    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));

    const projectId = process.env.FCM_PROJECT_ID?.trim() || 'raftar-gaddi';
    if (
      header.alg !== 'RS256' ||
      !header.kid ||
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}`
    ) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      throw new Error('Firebase ID token expired');
    }

    const certs = await this.fetchFirebasePublicCerts();
    const pem = certs[header.kid];
    if (!pem) {
      throw new Error(`No Firebase public cert found for kid=${header.kid}`);
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const valid = verifier.verify(pem, Buffer.from(parts[2], 'base64url'));
    if (!valid) {
      throw new Error('Firebase ID token signature invalid');
    }

    return {
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
    };
  }

  private generateRandomOtp(length: number): string {
    const chars = '0123456789';
    let otp = '';
    for (let i = 0; i < length; i++) {
      otp += chars[crypto.randomInt(chars.length)];
    }
    return otp;
  }
}
