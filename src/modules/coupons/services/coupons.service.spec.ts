import { CouponsService } from './coupons.service';

const firstRide = {
  id: 'c1',
  code: 'FIRSTRIDE',
  isActive: true,
  discountType: 'PERCENTAGE',
  discountValue: 100,
  maxDiscount: 100,
  minBookingAmount: null,
  maxUses: null,
  perCustomerLimit: 1,
  firstRideOnly: true,
  budget: 1000,
  vehicleTypeIds: [],
  validFrom: new Date(Date.now() - 1000),
  validTo: new Date(Date.now() + 100000),
};

function db({ coupon = firstRide as object, rides = 0, mine = 0, uses = 0, spent = 0 } = {}) {
  return {
    coupon: { findUnique: jest.fn().mockResolvedValue(coupon) },
    booking: {
      // The first-ride check has no couponId; the per-customer check does.
      count: jest.fn(({ where }) => Promise.resolve(where.couponId ? mine : rides)),
      aggregate: jest.fn().mockResolvedValue({ _count: uses, _sum: { discountAmount: spent } }),
    },
  } as any;
}

const evaluate = (data: Parameters<typeof db>[0], amount = 300) =>
  new CouponsService({} as any).evaluate(db(data), 'firstride', { customerId: 'u', amount });

describe('promo rules', () => {
  it('caps a free ride, and never discounts more than the fare', async () => {
    expect((await evaluate({}, 300)).discount).toBe(100);
    expect((await evaluate({}, 60)).discount).toBe(60);
  });

  it.each([
    ['not the first ride', { rides: 1 }],
    ['already used', { mine: 1 }],
    ['over budget', { spent: 950 }],
    ['used up', { coupon: { ...firstRide, maxUses: 5 }, uses: 5 }],
    ['expired', { coupon: { ...firstRide, validTo: new Date(0) } }],
  ])('refuses when %s', async (_, data) => {
    await expect(evaluate(data)).rejects.toMatchObject({ errorCode: 'PROMO_NOT_APPLICABLE' });
  });
});
