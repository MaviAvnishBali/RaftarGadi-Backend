export const PLATFORM_COMMISSION_PERCENT = 15;

/** The platform's cut. Tolls are a pass-through, so none is taken on them. */
export function platformCommission(fare: number, toll = 0): number {
  return Math.round(Math.max(0, fare - toll) * PLATFORM_COMMISSION_PERCENT) / 100;
}

/** What the driver keeps of a fare, rounded the same way the wallet is. */
export function driverShare(fare: number, toll = 0): number {
  return Math.round((fare - platformCommission(fare, toll)) * 100) / 100;
}
