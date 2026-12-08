import { TollService } from './toll.service';
import { driverShare } from '../../../common/commission';

const from = { lat: 28.63, lng: 77.21 };
const to = { lat: 28.35, lng: 76.93 };

describe('TollService', () => {
  const env = { ...process.env };
  let store: Record<string, string>;
  let fetchMock: jest.SpyInstance;
  let service: TollService;

  beforeEach(() => {
    process.env.GOOGLE_ROUTES_API_KEY = 'k';
    store = {};
    service = new TollService({
      get: async (k: string) => store[k] ?? null,
      set: async (k: string, v: string) => void (store[k] = v),
    } as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        routes: [{ travelAdvisory: { tollInfo: { estimatedPrice: [{ currencyCode: 'INR', units: '210' }] } } }],
      }),
    } as Response);
  });
  afterEach(() => {
    process.env = { ...env };
    fetchMock.mockRestore();
  });

  it('applies the vehicle multiplier and looks the route up once', async () => {
    expect(await service.tollFor(1.6, from, to)).toBe(336);
    expect(await service.tollFor(1, from, to)).toBe(210);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not look up exempt vehicles', async () => {
    expect(await service.tollFor(0, from, to)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('charges nothing, without failing, when Google is unreachable', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect(await service.tollFor(1.6, from, to)).toBe(0);
  });

  it('takes no commission on the toll', () => {
    expect(driverShare(436, 336)).toBe(421); // 85 of the ₹100 ride, plus the whole toll
  });
});
