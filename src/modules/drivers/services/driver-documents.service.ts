import { Injectable } from '@nestjs/common';
import { DocumentType } from '@prisma/client';
import { photoDirectory, removePhoto, savePhoto } from '../../../common/private-photos';
import { PrismaService } from '../../../database/prisma.service';
import { RedisService } from '../../../config/redis.service';
import { AppException } from '../../../common/exceptions/app.exception';
import { ReviewDocumentDto } from '../dto/review-document.dto';

/** What an admin must approve before a driver can be approved. */
export const REQUIRED_DOCUMENTS: DocumentType[] = ['LICENSE', 'AADHAAR', 'RC', 'INSURANCE', 'PHOTO'];
/**
 * Driver identity documents, streamed only to the owning driver or an admin.
 */
@Injectable()
export class DriverDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  get directory(): string {
    return photoDirectory('documents');
  }

  async upload(userId: string, documentType: DocumentType, data?: Buffer) {
    const driver = await this.prisma.driver.findUnique({
      where: { userId },
      include: { documents: true },
    });
    if (!driver) throw new AppException('NOT_FOUND', 'Driver profile not found', 404);
    const previous = driver.documents.find((d) => d.documentType === documentType);

    const fileName = await savePhoto('documents', data);

    const fields = { documentUrl: fileName, status: 'PENDING' as const, rejectionReason: null };
    const document = await this.prisma.driverDocument.upsert({
      where: { driverId_documentType: { driverId: driver.id, documentType } },
      create: { driverId: driver.id, documentType, ...fields },
      update: fields,
    });
    if (previous) await removePhoto('documents', previous.documentUrl);

    // Swapping an approved document must not keep the approval it earned.
    if (driver.kycStatus === 'APPROVED') {
      if (previous?.status === 'APPROVED') await this.stopDriver(driver, 'SUBMITTED');
    } else {
      const now = [...driver.documents.filter((d) => d.documentType !== documentType), document];
      const complete = REQUIRED_DOCUMENTS.every((type) =>
        now.some((d) => d.documentType === type && d.status !== 'REJECTED'),
      );
      if (complete) {
        await this.prisma.driver.update({
          where: { id: driver.id },
          data: { kycStatus: 'SUBMITTED', kycSubmittedAt: new Date() },
        });
      }
    }
    return document;
  }

  async review(documentId: string, dto: ReviewDocumentDto) {
    const reason = dto.reason?.trim();
    if (dto.status === 'REJECTED' && !reason) {
      throw new AppException('BAD_REQUEST', 'Say why the document is rejected.', 400);
    }
    // Matching the file name means an admin can only judge the photo they actually saw.
    const { count } = await this.prisma.driverDocument.updateMany({
      where: { id: documentId, documentUrl: dto.documentUrl },
      data: { status: dto.status, rejectionReason: dto.status === 'REJECTED' ? reason : null },
    });
    if (!count) {
      throw AppException.conflict('The driver has replaced this document. Reload and review it again.');
    }
    if (dto.status === 'REJECTED') {
      const document = await this.prisma.driverDocument.findUnique({
        where: { id: documentId },
        include: { driver: true },
      });
      await this.stopDriver(document!.driver, 'REJECTED');
    }
    return { id: documentId, status: dto.status };
  }

  /** The file to stream: for admins any document, for a driver only their own. */
  async fileFor(documentId: string, userId: string, isStaff: boolean): Promise<string> {
    const document = await this.prisma.driverDocument.findUnique({
      where: { id: documentId },
      include: { driver: true },
    });
    // Same answer for "missing" and "not yours", so ids cannot be probed.
    if (!document || (!isStaff && document.driver.userId !== userId)) {
      throw new AppException('NOT_FOUND', 'Document not found', 404);
    }
    return document.documentUrl;
  }

  /** Takes a driver out of service until they are approved again. */
  private async stopDriver(
    driver: { id: string; status: string },
    kycStatus: 'SUBMITTED' | 'REJECTED',
  ) {
    await this.prisma.driver.update({
      where: { id: driver.id },
      data: {
        kycStatus,
        isAvailable: false,
        ...(driver.status === 'SUSPENDED' ? {} : { status: 'OFFLINE' }),
      },
    });
    await this.redisService.client.zrem('drivers:online', driver.id);
  }
}
