import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DeliveryProofService } from '../services/delivery-proof.service';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

describe('delivery proof', () => {
  let dir: string;
  let booking: any;
  let prisma: any;
  let service: DeliveryProofService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pod-'));
    process.env.UPLOADS_DIR = dir;
    booking = { status: 'TRIP_STARTED', proofPhoto: null, driver: { userId: 'drv' }, customer: { userId: 'cust' } };
    prisma = {
      booking: {
        findUnique: jest.fn(async () => booking),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };
    service = new DeliveryProofService(prisma);
  });
  afterEach(async () => {
    delete process.env.UPLOADS_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('takes a photo from the assigned driver during the trip', async () => {
    await service.upload('b', 'drv', jpeg);
    expect(await readdir(service.directory)).toHaveLength(1);
  });

  it('refuses other drivers, finished trips and non-photos', async () => {
    await expect(service.upload('b', 'other', jpeg)).rejects.toThrow();
    await expect(service.upload('b', 'drv', Buffer.from('hello'))).rejects.toThrow('JPG or PNG');
    booking.status = 'TRIP_COMPLETED';
    await expect(service.upload('b', 'drv', jpeg)).rejects.toThrow('during the trip');
    expect(prisma.booking.updateMany).not.toHaveBeenCalled();
  });

  it('shows the photo only to the people on the trip and admins', async () => {
    booking.proofPhoto = 'p.jpg';
    await expect(service.fileFor('b', 'stranger', false)).rejects.toThrow();
    for (const who of ['drv', 'cust']) await expect(service.fileFor('b', who, false)).resolves.toBe('p.jpg');
    await expect(service.fileFor('b', 'admin', true)).resolves.toBe('p.jpg');
  });
});
