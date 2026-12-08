import { DriverStatus } from '@prisma/client';
import { Injectable, Logger } from '@nestjs/common';
import { DriversRepository } from '../repositories/drivers.repository';
import { RegisterDriverDto } from '../dto/register-driver.dto';
import { UpdateDriverDto } from '../dto/update-driver.dto';
import { REQUIRED_DOCUMENTS } from './driver-documents.service';
import { DriverQueryDto } from '../dto/driver-query.dto';
import { AppException } from '../../../common/exceptions/app.exception';
import { KycVerificationService } from './kyc-verification.service';
import { SubmitKycDto } from '../dto/submit-kyc.dto';
import { UlipService } from './ulip.service';
import { RedisService } from '../../../config/redis.service';

@Injectable()
export class DriversService {
  private readonly logger = new Logger(DriversService.name);

  constructor(
    private readonly driversRepo: DriversRepository,
    private readonly kycVerificationService: KycVerificationService,
    private readonly redisService: RedisService,
    private readonly ulip: UlipService,
  ) {}

  async getProfile(userId: string) {
    const driver = await this.driversRepo.findByUserId(userId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    return driver;
  }

  async getDashboard(userId: string) {
    const driver = await this.driversRepo.findByUserId(userId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);

    const dash = await this.driversRepo.getDashboardData(
      driver.id,
      driver.vehicle?.vehicleTypeId,
      driver.isAvailable,
    );

    return {
      driver,
      today: {
        earnings: dash.todayEarnings,
        tripsCount: dash.todayTrips,
      },
      wallet: driver.wallet || { balance: 0, totalEarned: 0 },
      activeBooking: dash.activeBooking,
    };
  }

  async updateProfile(userId: string, dto: UpdateDriverDto) {
    // A changed licence has to be reviewed again.
    return this.driversRepo.updateByUserId(userId, {
      ...dto,
      ...(dto.licenseNumber ? { kycStatus: 'SUBMITTED', isLicenseVerified: false } : {}),
    });
  }

  async registerDriver(userId: string, dto: RegisterDriverDto) {
    const existing = await this.driversRepo.findByUserId(userId);
    if (existing) throw new AppException('ERROR', 'Driver already registered', 400);
    return this.driversRepo.create(userId, dto);
  }

  async goOnline(userIdOrDriverId: string) {
    const driver =
      (await this.driversRepo.findByUserId(userIdOrDriverId)) ||
      (await this.driversRepo.findById(userIdOrDriverId));
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    if (driver.status === DriverStatus.SUSPENDED) {
      throw new AppException('FORBIDDEN', 'Your account is suspended. Please contact support.', 403);
    }
    if (driver.kycStatus !== 'APPROVED') {
      throw new AppException('FORBIDDEN', 'You can go online after your documents are approved.', 403);
    }
    await this.driversRepo.update(driver.id, { status: DriverStatus.ONLINE, isAvailable: true });
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      let heading = 0;
      let speed = 0;

      const loc = await this.redisService.client.get(`driver:location:${driver.id}`);
      if (loc) {
        try {
          const parsed = JSON.parse(loc);
          if (parsed.lat && parsed.lng) {
            lat = Number(parsed.lat);
            lng = Number(parsed.lng);
            heading = parsed.heading ?? 0;
            speed = parsed.speed ?? 0;
          }
        } catch (_) {}
      }

      if (lat === null || lng === null) {
        const lastLoc = await this.driversRepo.findLastLocation(driver.id);
        if (lastLoc) {
          lat = lastLoc.latitude;
          lng = lastLoc.longitude;
          heading = lastLoc.heading ?? 0;
          speed = lastLoc.speed ?? 0;
        }
      }

      if (lat !== null && lng !== null) {
        await this.redisService.client.geoadd('drivers:online', lng, lat, driver.id);
        await this.redisService.client.set(
          `driver:location:${driver.id}`,
          JSON.stringify({
            lat,
            lng,
            heading,
            speed,
            timestamp: Date.now(),
          }),
          'EX',
          86400,
        );
      }
    } catch (err) {
      this.logger.error(`Failed to restore driver ${driver.id} to Redis on goOnline: ${err}`);
    }
    return { success: true, status: DriverStatus.ONLINE, isAvailable: true };
  }

  async goOffline(userIdOrDriverId: string) {
    const driver =
      (await this.driversRepo.findByUserId(userIdOrDriverId)) ||
      (await this.driversRepo.findById(userIdOrDriverId));
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    if (driver.status !== DriverStatus.SUSPENDED) {
      await this.driversRepo.update(driver.id, { status: DriverStatus.OFFLINE, isAvailable: false });
    }
    try {
      await this.redisService.client.zrem('drivers:online', driver.id);
      // Retain last known coordinates in driver:location:${driver.id} with 24hr TTL
      // so goOnline can immediately re-publish to geospatial index
    } catch (err) {
      this.logger.error(`Failed to remove driver ${driver.id} from Redis on goOffline: ${err}`);
    }
    return { success: true, status: DriverStatus.OFFLINE, isAvailable: false };
  }

  async updateStatus(driverId: string, status: DriverStatus) {
    return this.driversRepo.update(driverId, { status });
  }

  async approveDriver(driverId: string) {
    // Approving also lifts a suspension (the admin app's "Re-activate").
    const driver = await this.driversRepo.findById(driverId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);

    // Lifting a suspension does not need the review again; a first approval does.
    const reactivating =
      driver.status === DriverStatus.SUSPENDED && driver.kycStatus === 'APPROVED';
    const missing = REQUIRED_DOCUMENTS.filter(
      (type) =>
        !driver.documents?.some((d) => d.documentType === type && d.status === 'APPROVED'),
    );
    if (!reactivating && missing.length) {
      throw new AppException(
        'BAD_REQUEST',
        `Approve these documents first: ${missing.join(', ')}`,
        400,
      );
    }
    return this.driversRepo.update(driverId, {
      kycStatus: 'APPROVED',
      kycVerifiedAt: new Date(),
      ...(driver.status === DriverStatus.SUSPENDED ? { status: DriverStatus.OFFLINE } : {}),
    });
  }

  async suspendDriver(driverId: string, reason: string) {
    // ponytail: the schema has no column for the reason; it is only logged.
    this.logger.warn(`Driver ${driverId} suspended: ${reason}`);
    await this.redisService.client.zrem('drivers:online', driverId);
    return this.driversRepo.update(driverId, { status: DriverStatus.SUSPENDED, isAvailable: false });
  }

  async findAll(query: DriverQueryDto) {
    return this.driversRepo.findAll(query);
  }

  async findById(id: string) {
    return this.driversRepo.findById(id);
  }

  async findByUserId(userId: string) {
    return this.driversRepo.findByUserId(userId);
  }

  async updateRating(driverId: string, newRating: number) {
    await this.driversRepo.update(driverId, { rating: newRating });
  }

  async verifyAndSaveLicense(userId: string, licenseNumber: string, dob?: string) {
    const driver = await this.getProfile(userId);
    const birthDate = dob ?? driver.dob?.toISOString().slice(0, 10);
    if (!birthDate) {
      throw new AppException('BAD_REQUEST', 'Date of birth is required to verify a licence', 400);
    }
    const { status } = await this.ulip.verifyLicense(licenseNumber, birthDate);
    const sameLicense = driver.licenseNumber === licenseNumber;
    await this.driversRepo.update(driver.id, {
      licenseNumber,
      dob: new Date(birthDate),
      isLicenseVerified: status === 'VERIFIED',
      ...(sameLicense ? {} : { kycStatus: 'SUBMITTED' }),
    });
    return { success: status === 'VERIFIED', verification: status };
  }

  /** Live government records for the admin who is reviewing a driver. */
  async getGovernmentVerification(driverId: string) {
    const driver = await this.driversRepo.findById(driverId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    const dob = driver.dob?.toISOString().slice(0, 10);
    const [license, vehicle] = await Promise.all([
      driver.licenseNumber && dob ? this.ulip.verifyLicense(driver.licenseNumber, dob) : null,
      driver.vehicle ? this.ulip.verifyVehicle(driver.vehicle.registrationNumber) : null,
    ]);
    if (license?.status === 'VERIFIED') {
      await this.driversRepo.update(driver.id, { isLicenseVerified: true });
    }
    return { configured: this.ulip.isConfigured, license, vehicle };
  }

  async submitKycDetails(userId: string, dto: SubmitKycDto) {
    const existing = await this.driversRepo.findByUserId(userId);
    const driverId = existing
      ? existing.id
      : (await this.driversRepo.create(userId, { licenseNumber: dto.licenseNumber })).id;

    const processed = await this.kycVerificationService.processKycSubmission(dto);
    const { status: verification } = await this.ulip.verifyLicense(processed.licenseNumber, dto.dob);

    const updatedDriver = await this.driversRepo.update(driverId, {
      licenseNumber: processed.licenseNumber,
      dob: processed.dob,
      licenseExpiry: processed.licenseExpiry,
      aadhaarNumber: processed.aadhaarNumber,
      maskedAadhaar: processed.maskedAadhaar,
      aadhaarName: processed.aadhaarName,
      kycStatus: 'SUBMITTED',
      kycSubmittedAt: processed.kycSubmittedAt,
      isLicenseVerified: verification === 'VERIFIED',
    });

    return {
      success: true,
      message: 'Driver identification and KYC details saved successfully',
      licenseVerification: verification,
      driver: {
        id: updatedDriver.id,
        licenseNumber: updatedDriver.licenseNumber,
        maskedAadhaar: updatedDriver.maskedAadhaar,
        aadhaarName: updatedDriver.aadhaarName,
        kycStatus: updatedDriver.kycStatus,
      },
    };
  }

  async updateHomeLocation(
    userId: string,
    body: { homeAddress: string; homeLat: number; homeLng: number },
  ) {
    const driver = await this.driversRepo.findByUserId(userId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    if (!body.homeAddress?.trim() || body.homeLat == null || body.homeLng == null) {
      throw new AppException('BAD_REQUEST', 'Home address and coordinates are required', 400);
    }
    return this.driversRepo.update(driver.id, {
      homeAddress: body.homeAddress.trim(),
      homeLat: Number(body.homeLat),
      homeLng: Number(body.homeLng),
    });
  }

  async setGoHomeMode(userId: string, enabled: boolean) {
    const driver = await this.driversRepo.findByUserId(userId);
    if (!driver) throw new AppException('ERROR', 'Driver profile not found', 404);
    if (enabled && (driver.homeLat == null || driver.homeLng == null)) {
      throw new AppException(
        'BAD_REQUEST',
        'Please set your Home Location in Profile before enabling Go Home mode',
        400,
      );
    }
    return this.driversRepo.update(driver.id, {
      goHomeModeEnabled: enabled,
    });
  }
}
