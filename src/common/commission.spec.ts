import { driverShare } from './commission';

it('matches what the wallet records', () => {
  expect(driverShare(155.93)).toBe(132.54);
  expect(driverShare(87.55)).toBe(74.42);
});
