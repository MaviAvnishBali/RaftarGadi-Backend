import { UlipService } from '../services/ulip.service';

const reply = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;
const login = reply({ response: { id: 'tok' } });
const record = (responseStatus: string, response: unknown) =>
  reply({ response: [{ responseStatus, response }] });

describe('UlipService', () => {
  const dl = 'DL1420110012345';
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.ULIP_USERNAME = 'u';
    process.env.ULIP_PASSWORD = 'p';
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => {
    fetchMock.mockRestore();
    delete process.env.ULIP_USERNAME;
    delete process.env.ULIP_PASSWORD;
  });

  const run = () => new UlipService().verifyLicense(dl, '1990-01-01');

  it('verifies only when the record echoes the licence number', async () => {
    fetchMock.mockResolvedValueOnce(login).mockResolvedValueOnce(record('SUCCESS', { dlNo: 'DL14 20110012345' }));
    expect((await run()).status).toBe('VERIFIED');
  });

  it('does not verify an empty or error record', async () => {
    fetchMock.mockResolvedValueOnce(login).mockResolvedValueOnce(record('SUCCESS', 'Details not found'));
    expect((await run()).status).toBe('NOT_FOUND');
  });

  it('fails closed on outage', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect((await run()).status).toBe('UNAVAILABLE');
  });

  it('makes no call without credentials', async () => {
    delete process.env.ULIP_USERNAME;
    expect((await run()).status).toBe('UNAVAILABLE');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
