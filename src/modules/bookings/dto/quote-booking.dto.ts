import { IsNumber, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class QuoteBookingDto {
  @ApiProperty()
  @IsUUID()
  vehicleTypeId!: string;

  @ApiProperty()
  @IsNumber()
  @Min(-90)
  @Max(90)
  pickupLat!: number;

  @ApiProperty()
  @IsNumber()
  @Min(-180)
  @Max(180)
  pickupLng!: number;

  @ApiProperty()
  @IsNumber()
  @Min(-90)
  @Max(90)
  dropLat!: number;

  @ApiProperty()
  @IsNumber()
  @Min(-180)
  @Max(180)
  dropLng!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedDistanceKm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedDurationMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  couponCode?: string;
}
