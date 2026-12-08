import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { AppException } from '../../../common/exceptions/app.exception';
import { photoDirectory, removePhoto, savePhoto } from '../../../common/private-photos';

const FOLDER = 'delivery-proofs';

/** The driver's photo of the delivered goods. */
@Injectable()
export class DeliveryProofService {
  constructor(private readonly prisma: PrismaService) {}

  get directory(): string {
    return photoDirectory(FOLDER);
  }

  /** Only the assigned driver, and only while the trip is running. */
  async upload(bookingId: string, userId: string, data?: Buffer) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { driver: true },
    });
    if (!booking || booking.driver?.userId !== userId) throw AppException.forbidden();
    if (booking.status !== 'TRIP_STARTED') {
      throw AppException.conflict('A delivery photo can only be added during the trip.');
    }
    const fileName = await savePhoto(FOLDER, data);
    // Conditional on the status, so a finished trip's proof can never be swapped.
    const { count } = await this.prisma.booking.updateMany({
      where: { id: bookingId, status: 'TRIP_STARTED' },
      data: { proofPhoto: fileName, proofTakenAt: new Date() },
    });
    if (!count) {
      await removePhoto(FOLDER, fileName);
      throw AppException.conflict('This trip changed meanwhile.');
    }
    if (booking.proofPhoto) await removePhoto(FOLDER, booking.proofPhoto);
    return { uploaded: true };
  }

  /** The file to stream: for the trip's customer, its driver, or an admin. */
  async fileFor(bookingId: string, userId: string, isStaff: boolean): Promise<string> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { driver: true, customer: true },
    });
    const mine = booking?.driver?.userId === userId || booking?.customer?.userId === userId;
    if (!booking?.proofPhoto || (!isStaff && !mine)) {
      throw new AppException('NOT_FOUND', 'No delivery photo', 404);
    }
    return booking.proofPhoto;
  }
}
