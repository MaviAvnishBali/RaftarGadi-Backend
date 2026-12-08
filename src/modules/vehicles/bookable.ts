/** A vehicle type drivers can register and customers can book: switched on and priced. */
export const BOOKABLE_VEHICLE_TYPE = {
  isActive: true,
  pricingRules: { some: { isActive: true } },
} as const;
