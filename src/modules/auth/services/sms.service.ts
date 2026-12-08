import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '@common/exceptions';

/** One-time codes by SMS through Twilio Verify, which creates and checks the code itself. */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  /** False when this number's code is generated locally and only logged. */
  usesTwilio(phone: string): boolean {
    if (process.env.SMS_PROVIDER !== 'twilio') return false;
    if (process.env.NODE_ENV === 'production') return true;
    return !(process.env.SMS_CONSOLE_NUMBERS || '').split(',').includes(phone);
  }

  async sendCode(phone: string): Promise<void> {
    // Indian mobiles only: open international sending invites SMS-pumping fraud.
    if (!/^\+91[6-9]\d{9}$/.test(phone)) {
      throw new AppException('BAD_REQUEST', 'Enter a valid Indian mobile number.', 400);
    }
    const { ok, body } = await this.call('Verifications', { To: phone, Channel: 'sms' });
    if (!ok) {
      this.logger.error(`Twilio send failed (${body.code}): ${this.redact(body.message)}`);
      throw new AppException('SMS_FAILED', 'Could not send the code to this number.', 502);
    }
  }

  async checkCode(phone: string, code: string): Promise<boolean> {
    const { ok, status, body } = await this.call('VerificationCheck', { To: phone, Code: code });
    // 404: no code is pending for this number (expired, used or never sent).
    if (status === 404) return false;
    if (!ok) {
      this.logger.error(`Twilio check failed (${body.code}): ${this.redact(body.message)}`);
      throw new AppException('SMS_FAILED', 'Could not verify the code. Try again.', 502);
    }
    return body.status === 'approved';
  }

  /** Keeps phone numbers out of the logs. */
  private redact(message: unknown): string {
    return String(message ?? '').replace(/\+?\d{8,}/g, '[number]');
  }

  private async call(resource: string, params: Record<string, string>) {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_VERIFY_SERVICE_SID: service } =
      process.env;
    if (!sid || !token || !service) {
      this.logger.error('SMS_PROVIDER is twilio but the TWILIO_* settings are incomplete');
      throw new AppException('SMS_FAILED', 'SMS is not available right now.', 503);
    }
    try {
      const res = await fetch(`https://verify.twilio.com/v2/Services/${service}/${resource}`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await res.json()) as { status?: string; code?: number; message?: string };
      return { ok: res.ok, status: res.status, body };
    } catch (err) {
      this.logger.error(`Twilio unreachable: ${err}`);
      throw new AppException('SMS_FAILED', 'SMS is not available right now.', 503);
    }
  }
}
