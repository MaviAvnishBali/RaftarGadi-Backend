import { Module } from '@nestjs/common';
import { PricingService } from './services/pricing.service';
import { TollService } from './services/toll.service';
import { PricingController } from './controllers/pricing.controller';
import { PricingRepository } from './repositories/pricing.repository';
import { PrismaService } from '../../database/prisma.service';

@Module({
  controllers: [PricingController],
  providers: [PricingService, PricingRepository, PrismaService, TollService],
  exports: [PricingService, TollService],
})
export class PricingModule {}
