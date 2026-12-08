import { Module } from '@nestjs/common';
import { BookingsController } from './controllers/bookings.controller';
import { BookingsService } from './services/bookings.service';
import { BookingStateMachineService } from './services/booking-state-machine.service';
import { DeliveryProofService } from './services/delivery-proof.service';
import { DriverMatchingService } from './services/driver-matching.service';
import { BookingsRepository } from './repositories/bookings.repository';

import { ServiceableAreasModule } from '../serviceable-areas/serviceable-areas.module';

import { PricingModule } from '../pricing/pricing.module';
import { CouponsModule } from '../coupons/coupons.module';

@Module({
  imports: [ServiceableAreasModule, PricingModule, CouponsModule],
  controllers: [BookingsController],
  providers: [
    BookingsService,
    BookingStateMachineService,
    DriverMatchingService,
    DeliveryProofService,
    BookingsRepository,
  ],
  exports: [BookingsService],
})
export class BookingsModule {}
