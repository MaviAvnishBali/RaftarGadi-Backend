import { Injectable, Logger } from '@nestjs/common';
import { SubmitKycDto } from '../dto/submit-kyc.dto';

@Injectable()
export class KycVerificationService {
  private readonly logger = new Logger(KycVerificationService.name);

  /**
   * Generates UIDAI-compliant masked Aadhaar (e.g. XXXXXXXX5678).
   */
  maskAadhaar(aadhaarNumber: string): string {
    const cleanNumber = aadhaarNumber.replace(/[\s-]/g, '');
    if (cleanNumber.length < 4) return cleanNumber;
    return 'X'.repeat(cleanNumber.length - 4) + cleanNumber.slice(-4);
  }

  /**
   * Prepares and validates KYC payload for storage. Licence checks go through UlipService.
   */
  async processKycSubmission(dto: SubmitKycDto) {
    this.logger.log('Processing driver KYC submission');

    const cleanAadhaar = dto.aadhaarNumber.replace(/[\s-]/g, '');
    const maskedAadhaar = this.maskAadhaar(cleanAadhaar);

    return {
      licenseNumber: dto.licenseNumber.toUpperCase().trim(),
      dob: new Date(dto.dob),
      licenseExpiry: dto.licenseExpiry ? new Date(dto.licenseExpiry) : undefined,
      aadhaarNumber: null, // only the masked form is kept (UIDAI)
      maskedAadhaar,
      aadhaarName: dto.aadhaarName.trim(),
      kycSubmittedAt: new Date(),
    };
  }
}
