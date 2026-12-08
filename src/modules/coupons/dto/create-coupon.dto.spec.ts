import { ValidationPipe } from '@nestjs/common';
import { CreateCouponDto } from './create-coupon.dto';

// Same options as main.ts: implicit conversion once turned date strings into rejected Dates.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

it('accepts the request the admin app sends', async () => {
  const body = {
    code: 'FIRSTRIDE',
    discountType: 'PERCENTAGE',
    discountValue: 100,
    maxDiscount: 100,
    maxUses: null,
    minBookingAmount: null,
    budget: 500,
    perCustomerLimit: 1,
    firstRideOnly: true,
    vehicleTypeIds: [],
    validFrom: '2026-12-08T00:00:00.000Z',
    validTo: '2027-01-07T23:59:59.000Z',
  };
  const dto = await pipe.transform(body, { type: 'body', metatype: CreateCouponDto });
  expect(dto).toMatchObject({ code: 'FIRSTRIDE', validFrom: body.validFrom, maxUses: null });
});
