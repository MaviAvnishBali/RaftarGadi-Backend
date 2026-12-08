import { VehiclesService } from '../services/vehicles.service';

const TYPE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function setup({ bookable = true, rule = null as any } = {}) {
  const prisma: any = {
    driver: {
      findUnique: jest.fn().mockResolvedValue({ id: 'd1', kycStatus: 'APPROVED', status: 'ONLINE' }),
      update: jest.fn(),
    },
    vehicleType: {
      findFirst: jest.fn().mockResolvedValue(bookable ? { id: TYPE } : null),
      update: jest.fn(),
    },
    pricingRule: { findFirst: jest.fn().mockResolvedValue(rule), create: jest.fn(), update: jest.fn() },
    booking: { count: jest.fn().mockResolvedValue(0) },
    $transaction: jest.fn((run) => run(prisma)),
  };
  const repo: any = {
    findByDriverId: jest.fn().mockResolvedValue({ id: 'v1', vehicleTypeId: OTHER }),
    updateVehicle: jest.fn(),
    createVehicle: jest.fn(),
  };
  return { prisma, repo, service: new VehiclesService(repo, prisma, {} as any) };
}

describe('vehicle type rules', () => {
  it.each(['tata-ace', TYPE])('rejects an unavailable type (%s) instead of picking another', async (id) => {
    const { service, repo } = setup({ bookable: false });
    await expect(
      service.registerVehicle('u1', { vehicleTypeId: id, registrationNumber: 'DL01AB1234' }),
    ).rejects.toMatchObject({ errorCode: 'VEHICLE_TYPE_UNAVAILABLE' });
    expect(repo.createVehicle).not.toHaveBeenCalled();
    expect(repo.updateVehicle).not.toHaveBeenCalled();
  });

  it('sends an approved driver back for approval when the type changes', async () => {
    const { service, prisma } = setup();
    await service.registerVehicle('u1', { vehicleTypeId: TYPE, registrationNumber: 'DL01AB1234' });
    expect(prisma.driver.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { kycStatus: 'SUBMITTED', isAvailable: false, status: 'OFFLINE' },
    });
  });

  it('will not switch on a type that has no price', async () => {
    const { service, prisma } = setup();
    await expect(service.updateVehicleType(TYPE, { isActive: true })).rejects.toMatchObject({
      errorCode: 'PRICE_REQUIRED',
    });
    expect(prisma.vehicleType.update).not.toHaveBeenCalled();
  });
});
