import { BookingsService } from '../services/bookings.service';
import { UsersService } from '../../users/services/users.service';
import { Role } from '../../../common/enums';

const OWNER = 'cust-user';
const booking = (over: object = {}) => ({
  id: 'b1',
  bookingNumber: 'BK-1',
  status: 'TRIP_STARTED',
  proofPhoto: 'proof.jpg',
  driverId: 'd1',
  finalFare: null,
  estimatedFare: 200,
  paymentMethod: 'CASH',
  customer: { userId: OWNER },
  driver: { userId: 'drv-user' },
  ...over,
});

function setup(current: object, casCount = 1) {
  const prisma: any = {
    driver: { findUnique: jest.fn().mockResolvedValue({ id: 'd1' }), update: jest.fn() },
    booking: { updateMany: jest.fn().mockResolvedValue({ count: casCount }), findUnique: jest.fn() },
    bookingStatusHistory: { create: jest.fn() },
    pricingRule: { findFirst: jest.fn().mockResolvedValue(null) },
    driverWallet: {
      findUnique: jest.fn().mockResolvedValue({ id: 'w1' }),
      update: jest.fn().mockResolvedValue({ balance: -30 }),
    },
    walletTransaction: { create: jest.fn() },
  };
  prisma.$transaction = (cb: any) => cb(prisma);
  const service = new BookingsService(
    { findById: jest.fn().mockResolvedValue(current) } as any,
    { validateTransition: jest.fn(), isCancellable: () => true } as any,
    prisma,
    { emit: jest.fn() } as any,
    { client: { get: jest.fn().mockResolvedValue('4321') } } as any,
    {} as any,
  );
  return { service, prisma };
}

describe('booking access and settlement', () => {
  it('hides a booking from strangers and the OTP from the driver', async () => {
    const { service } = setup(booking());
    await expect(service.findForUser('b1', 'stranger', Role.CUSTOMER)).rejects.toThrow();
    expect(await service.findForUser('b1', 'drv-user', Role.DRIVER)).not.toHaveProperty('startOtp');
    expect(await service.findForUser('b1', OWNER, Role.CUSTOMER)).toHaveProperty('startOtp', '4321');
  });

  it('does not let an admin cancel a delivered trip', async () => {
    const { service, prisma } = setup(booking({ status: 'TRIP_COMPLETED' }));
    await expect(service.cancelBooking('b1', 'admin', Role.ADMIN)).rejects.toThrow();
    expect(prisma.booking.updateMany).not.toHaveBeenCalled();
  });

  it('stops a stranger cancelling', async () => {
    const { service } = setup(booking({ status: 'REQUESTED' }));
    await expect(service.cancelBooking('b1', 'stranger', Role.CUSTOMER)).rejects.toThrow();
  });

  it('will not complete a trip without a delivery photo', async () => {
    const { service, prisma } = setup(booking({ proofPhoto: null }));
    await expect(service.completeTrip('b1', 'drv-user', 5, 15)).rejects.toThrow('delivery photo');
    expect(prisma.driverWallet.update).not.toHaveBeenCalled();
  });

  it('charges commission on a cash trip instead of paying the fare again', async () => {
    const { service, prisma } = setup(booking());
    await service.completeTrip('b1', 'drv-user', 5, 15);
    expect(prisma.driverWallet.update.mock.calls[0][0].data.balance).toEqual({ increment: -30 });
  });

  it('pays the driver the promo discount they did not collect in cash', async () => {
    const { service, prisma } = setup(booking({ discountAmount: 100 }));
    await service.completeTrip('b1', 'drv-user', 5, 15);
    expect(prisma.driverWallet.update.mock.calls[1][0].data.balance).toEqual({ increment: 100 });
    expect(prisma.walletTransaction.create.mock.calls[1][0].data).toMatchObject({
      type: 'ADJUSTMENT',
      amount: 100,
    });
  });

  it('does not touch the wallet when the trip was already completed', async () => {
    const { service, prisma } = setup(booking(), 0);
    await expect(service.completeTrip('b1', 'drv-user', 5, 15)).rejects.toThrow('changed meanwhile');
    expect(prisma.driverWallet.update).not.toHaveBeenCalled();
  });
});

describe('role assignment', () => {
  it('never grants a staff role from a login request', async () => {
    const repo: any = {
      findByPhone: jest.fn().mockResolvedValue({ id: '1', role: 'CUSTOMER' }),
      update: jest.fn(),
      create: jest.fn(),
    };
    await expect(new UsersService(repo).findOrCreateByPhone('x', Role.SUPER_ADMIN)).rejects.toThrow();
    expect(repo.update).not.toHaveBeenCalled();
  });
});
