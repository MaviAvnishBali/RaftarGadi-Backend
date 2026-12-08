import { IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ValidateCouponDto {
  @ApiProperty()
  @IsString()
  code!: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  bookingAmount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicleTypeId?: string;
}
