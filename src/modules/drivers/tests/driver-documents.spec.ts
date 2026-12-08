import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DriverDocumentsService, REQUIRED_DOCUMENTS } from '../services/driver-documents.service';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const doc = (documentType: string, status = 'APPROVED') => ({ documentType, status, documentUrl: 'old.jpg' });

describe('driver documents', () => {
  let dir: string;
  let prisma: any;
  let service: DriverDocumentsService;
  let driver: any;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'docs-'));
    process.env.UPLOADS_DIR = dir;
    driver = { id: 'd1', userId: 'u1', status: 'OFFLINE', kycStatus: 'PENDING', documents: [] };
    prisma = {
      driver: { findUnique: jest.fn(async () => driver), update: jest.fn() },
      driverDocument: {
        upsert: jest.fn(async ({ create }) => create),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(async () => ({ documentUrl: 'a.jpg', driver })),
      },
    };
    service = new DriverDocumentsService(prisma, { client: { zrem: jest.fn() } } as any);
  });
  afterEach(async () => {
    delete process.env.UPLOADS_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses anything that is not really a photo', async () => {
    await expect(service.upload('u1', 'LICENSE', Buffer.from('<script>'))).rejects.toThrow('JPG or PNG');
    expect(prisma.driverDocument.upsert).not.toHaveBeenCalled();
  });

  it('stores the photo and submits the driver once all are there', async () => {
    driver.documents = REQUIRED_DOCUMENTS.slice(1).map((t) => doc(t, 'PENDING'));
    await service.upload('u1', REQUIRED_DOCUMENTS[0], jpeg);
    expect(await readdir(service.directory)).toHaveLength(1);
    expect(prisma.driver.update.mock.calls[0][0].data.kycStatus).toBe('SUBMITTED');
  });

  it('sends an approved driver back to review when they swap an approved document', async () => {
    Object.assign(driver, { kycStatus: 'APPROVED', status: 'ONLINE', documents: [doc('LICENSE')] });
    await service.upload('u1', 'LICENSE', jpeg);
    expect(prisma.driver.update.mock.calls[0][0].data).toMatchObject({ kycStatus: 'SUBMITTED', status: 'OFFLINE' });
  });

  it('needs a reason to reject, and rejecting stops the driver', async () => {
    await expect(service.review('x', { status: 'REJECTED', documentUrl: 'a.jpg' })).rejects.toThrow('why');
    await service.review('x', { status: 'REJECTED', documentUrl: 'a.jpg', reason: 'blurred' });
    expect(prisma.driver.update.mock.calls[0][0].data.kycStatus).toBe('REJECTED');
  });

  it('will not approve a photo the admin has not seen', async () => {
    prisma.driverDocument.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.review('x', { status: 'APPROVED', documentUrl: 'old.jpg' })).rejects.toThrow('replaced');
  });

  it('shows a document only to its driver or an admin', async () => {
    await expect(service.fileFor('x', 'someone-else', false)).rejects.toThrow('not found');
    await expect(service.fileFor('x', 'u1', false)).resolves.toBe('a.jpg');
    await expect(service.fileFor('x', 'admin', true)).resolves.toBe('a.jpg');
  });
});
