import { Injectable, Logger } from '@nestjs/common';

export type UlipStatus = 'VERIFIED' | 'NOT_FOUND' | 'UNAVAILABLE';
export interface UlipResult {
  status: UlipStatus;
  source: string;
  data?: unknown;
}

const normalise = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * ULIP (goulip.in) client: SARATHI (driving licence) and VAHAN (vehicle RC).
 * Fails closed: anything unexpected is UNAVAILABLE, never VERIFIED.
 * ponytail: request/response shapes come from public integrations, not the official
 * spec (it needs a ULIP login). Confirm against staging once credentials exist.
 */
@Injectable()
export class UlipService {
  private readonly logger = new Logger(UlipService.name);
  private token?: string;

  private get baseUrl(): string {
    return process.env.ULIP_BASE_URL || 'https://www.ulipstaging.dpiit.gov.in/ulip/v1.0.0';
  }

  get isConfigured(): boolean {
    return !!(process.env.ULIP_USERNAME && process.env.ULIP_PASSWORD);
  }

  verifyLicense(licenseNumber: string, dob: string): Promise<UlipResult> {
    return this.lookup('SARATHI/01', { dlnumber: licenseNumber, dob }, licenseNumber);
  }

  verifyVehicle(registrationNumber: string): Promise<UlipResult> {
    const vehiclenumber = normalise(registrationNumber);
    return this.lookup('VAHAN/04', { vehiclenumber }, vehiclenumber);
  }

  private post(path: string, body: object, token?: string): Promise<Response> {
    return fetch(`${this.baseUrl}/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  }

  private async login(): Promise<string> {
    const res = await this.post('user/login', {
      username: process.env.ULIP_USERNAME,
      password: process.env.ULIP_PASSWORD,
    });
    const json: any = await res.json();
    const token = json?.response?.id ?? json?.token;
    if (!res.ok || typeof token !== 'string') throw new Error(`ULIP login failed (${res.status})`);
    return token;
  }

  private async lookup(path: string, body: object, expectedId: string): Promise<UlipResult> {
    const source = `ULIP_${path.split('/')[0]}`;
    if (!this.isConfigured) return { status: 'UNAVAILABLE', source };
    try {
      this.token ??= await this.login();
      let res = await this.post(path, body, this.token);
      if (res.status === 401) {
        this.token = await this.login();
        res = await this.post(path, body, this.token);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const json: any = await res.json();
      const entry = json?.response?.[0];
      if (!entry) throw new Error('Unrecognised ULIP response');
      const data = entry.response;
      // Positive match only: the record must echo the number we asked about.
      const found =
        String(entry.responseStatus).toUpperCase() === 'SUCCESS' &&
        normalise(JSON.stringify(data ?? '')).includes(normalise(expectedId));
      return found ? { status: 'VERIFIED', source, data } : { status: 'NOT_FOUND', source };
    } catch (err) {
      // No request body in logs: it holds personal data.
      this.logger.warn(`${path} unavailable: ${(err as Error).message}`);
      return { status: 'UNAVAILABLE', source };
    }
  }
}
