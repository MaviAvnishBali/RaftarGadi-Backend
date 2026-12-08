import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@config/redis.service';

export type AppTarget = 'customer' | 'driver' | 'admin';

export interface AppVersionPolicy {
  app: AppTarget;
  minVersion: string;
  latestVersion: string;
  minBuildNumber: number;
  latestBuildNumber: number;
  updateUrl: string;
  title: string;
  message: string;
}

export interface AppVersionCheckResponse extends AppVersionPolicy {
  forceUpdate: boolean;
  softUpdate: boolean;
}

export interface DriverAppSettings {
  showBookingAmountToDriver: boolean;
  defaultFreeLoadingMinutes: number;
  defaultFreeUnloadingMinutes: number;
  defaultWaitingChargePerMin: number;
}

@Injectable()
export class AppVersionService {
  private readonly logger = new Logger(AppVersionService.name);

  constructor(private readonly redisService: RedisService) {}

  private getDefaultPolicy(app: AppTarget): AppVersionPolicy {
    const prefix = app.toUpperCase();
    const defaultUrls: Record<AppTarget, string> = {
      customer: 'https://play.google.com/store/apps/details?id=com.raftargaddi.customer',
      driver: 'https://play.google.com/store/apps/details?id=com.raftargaddi.driver',
      admin: 'https://play.google.com/store/apps/details?id=com.raftargaddi.admin',
    };

    return {
      app,
      minVersion: process.env[`${prefix}_MIN_VERSION`]?.trim() || '1.0.0',
      latestVersion: process.env[`${prefix}_LATEST_VERSION`]?.trim() || '1.0.0',
      minBuildNumber: parseInt(process.env[`${prefix}_MIN_BUILD`] || '1', 10) || 1,
      latestBuildNumber: parseInt(process.env[`${prefix}_LATEST_BUILD`] || '1', 10) || 1,
      updateUrl: process.env[`${prefix}_STORE_URL`]?.trim() || defaultUrls[app],
      title: 'Update Required',
      message:
        'A newer version of Raftar Gaddi is available with important improvements. Please update to continue.',
    };
  }

  async getPolicy(app: AppTarget): Promise<AppVersionPolicy> {
    const base = this.getDefaultPolicy(app);
    try {
      const raw = await this.redisService.get(`app_version_config:${app}`);
      if (raw) {
        const override = JSON.parse(raw) as Partial<AppVersionPolicy>;
        return { ...base, ...override, app };
      }
    } catch (err) {
      this.logger.warn(`Failed to read Redis app_version_config:${app}: ${err}`);
    }
    return base;
  }

  async updatePolicy(app: AppTarget, patch: Partial<AppVersionPolicy>): Promise<AppVersionPolicy> {
    const current = await this.getPolicy(app);
    const updated: AppVersionPolicy = {
      ...current,
      ...patch,
      app,
    };
    await this.redisService.set(`app_version_config:${app}`, JSON.stringify(updated));
    this.logger.log(`Updated app version policy for ${app}: min=${updated.minVersion}(${updated.minBuildNumber})`);
    return updated;
  }

  async checkVersion(
    appRaw?: string,
    currentVersion?: string,
    currentBuildStr?: string,
  ): Promise<AppVersionCheckResponse> {
    const app: AppTarget =
      appRaw === 'driver' || appRaw === 'admin' ? appRaw : 'customer';
    const policy = await this.getPolicy(app);

    const curVer = (currentVersion || '1.0.0').split('+')[0] || '1.0.0';
    const curBuild = parseInt(currentBuildStr || '1', 10) || 1;

    const minCmp = this.compareVersions(curVer, policy.minVersion);
    const forceUpdate =
      minCmp < 0 || (minCmp === 0 && curBuild < policy.minBuildNumber);

    const latestCmp = this.compareVersions(curVer, policy.latestVersion);
    const softUpdate =
      !forceUpdate &&
      (latestCmp < 0 || (latestCmp === 0 && curBuild < policy.latestBuildNumber));

    return {
      ...policy,
      forceUpdate,
      softUpdate,
    };
  }

  private compareVersions(a: string, b: string): number {
    const pa = a.split('.').map((n) => parseInt(n.replace(/\D/g, ''), 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n.replace(/\D/g, ''), 10) || 0);
    const len = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < len; i++) {
      const va = i < pa.length ? pa[i] : 0;
      const vb = i < pb.length ? pb[i] : 0;
      if (va < vb) return -1;
      if (va > vb) return 1;
    }
    return 0;
  }

  private getDefaultDriverSettings(): DriverAppSettings {
    return {
      showBookingAmountToDriver: true,
      defaultFreeLoadingMinutes: 15,
      defaultFreeUnloadingMinutes: 15,
      defaultWaitingChargePerMin: 2,
    };
  }

  async getDriverSettings(): Promise<DriverAppSettings> {
    const base = this.getDefaultDriverSettings();
    try {
      const raw = await this.redisService.get('driver_app_settings');
      if (raw) {
        const override = JSON.parse(raw) as Partial<DriverAppSettings>;
        return { ...base, ...override };
      }
    } catch (err) {
      this.logger.warn(`Failed to read Redis driver_app_settings: ${err}`);
    }
    return base;
  }

  async updateDriverSettings(patch: Partial<DriverAppSettings>): Promise<DriverAppSettings> {
    const current = await this.getDriverSettings();
    const updated: DriverAppSettings = {
      ...current,
      ...patch,
    };
    await this.redisService.set('driver_app_settings', JSON.stringify(updated));
    this.logger.log(
      `Updated driver settings: showBookingAmountToDriver=${updated.showBookingAmountToDriver}`,
    );
    return updated;
  }
}
