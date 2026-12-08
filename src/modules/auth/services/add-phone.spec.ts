import { AuthService } from './auth.service';

// firebase-admin is ESM-only underneath, which jest cannot load; it is not used here.
jest.mock('../../notifications/services/fcm.service', () => ({ FcmService: class {} }));

function setup({ phone = 'g_abc', taken = false, storedOtp = '123456' } = {}) {
  const users: any = {
    findById: jest.fn().mockResolvedValue({ id: 'u1', phone }),
    findByPhone: jest.fn().mockResolvedValue(taken ? { id: 'other' } : null),
    setPhone: jest.fn(),
  };
  const redis: any = {
    get: jest.fn((key: string) => Promise.resolve(key.startsWith('otp:') ? storedOtp : null)),
    set: jest.fn(),
    del: jest.fn(),
  };
  const service = Object.create(AuthService.prototype);
  const smsService = { usesTwilio: () => false };
  Object.assign(service, { usersService: users, redisService: redis, configService: {}, smsService });
  return { service: service as AuthService, users };
}

describe('adding a phone number to a Google account', () => {
  it('saves a verified number', async () => {
    const { service, users } = setup();
    await service.addPhone('u1', '+919876543210', '123456');
    expect(users.setPhone).toHaveBeenCalledWith('u1', '+919876543210');
  });

  it.each([
    ['the code is wrong', { storedOtp: '999999' }],
    ['the number belongs to someone else', { taken: true }],
    ['the account already has a number', { phone: '+919000000000' }],
  ])('refuses when %s', async (_, options) => {
    const { service, users } = setup(options);
    await expect(service.addPhone('u1', '+919876543210', '123456')).rejects.toThrow();
    expect(users.setPhone).not.toHaveBeenCalled();
  });
});
