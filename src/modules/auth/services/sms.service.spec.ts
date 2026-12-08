import { SmsService } from './sms.service';

describe('SmsService', () => {
  const env = { ...process.env };
  let fetchMock: jest.SpyInstance;
  const reply = (status: number, body: object) =>
    fetchMock.mockResolvedValue({ ok: status < 300, status, json: async () => body } as Response);

  beforeEach(() => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      SMS_PROVIDER: 'twilio',
      TWILIO_ACCOUNT_SID: 'AC1',
      TWILIO_AUTH_TOKEN: 't',
      TWILIO_VERIFY_SERVICE_SID: 'VA1',
      SMS_CONSOLE_NUMBERS: '+919000000011',
    });
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => {
    process.env = { ...env };
    fetchMock.mockRestore();
  });

  it('keeps test numbers on console, except in production', () => {
    const sms = new SmsService();
    expect(sms.usesTwilio('+919000000011')).toBe(false);
    expect(sms.usesTwilio('+919876543210')).toBe(true);
    process.env.NODE_ENV = 'production';
    expect(sms.usesTwilio('+919000000011')).toBe(true);
  });

  it('never texts a non-Indian number', async () => {
    await expect(new SmsService().sendCode('+14155550100')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a refused send', async () => {
    reply(403, { code: 21608, message: 'unverified' });
    await expect(new SmsService().sendCode('+919876543210')).rejects.toThrow('Could not send');
  });

  it.each([
    [200, { status: 'approved' }, true],
    [200, { status: 'pending' }, false],
    [404, { code: 20404 }, false],
  ])('check %s %o gives %s', async (status, body, expected) => {
    reply(status, body);
    await expect(new SmsService().checkCode('+919876543210', '123456')).resolves.toBe(expected);
  });
});
