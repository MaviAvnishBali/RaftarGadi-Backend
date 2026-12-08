import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateVehicleTypeDto } from './create-vehicle-type.dto';

export class UpdateVehicleTypeDto extends PartialType(CreateVehicleTypeDto) {
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
