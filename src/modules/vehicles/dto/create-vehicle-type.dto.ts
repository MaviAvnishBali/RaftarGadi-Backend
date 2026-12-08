import { IsString, IsNotEmpty, IsOptional, IsNumber, IsEnum, Min, Max } from 'class-validator';
import { VehicleCategory } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateVehicleTypeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ enum: VehicleCategory })
  @IsEnum(VehicleCategory)
  @IsOptional()
  category?: VehicleCategory;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  maxWeightKg?: number;

  @ApiPropertyOptional({ description: 'Times the car toll this vehicle pays; 0 is exempt' })
  @IsNumber()
  @Min(0)
  @Max(10)
  @IsOptional()
  tollMultiplier?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  dimensions?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  iconUrl?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Initial base fare in INR' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  baseFare?: number;

  @ApiPropertyOptional({ description: 'Initial per km rate in INR' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  perKmCharge?: number;

  @ApiPropertyOptional({ description: 'Initial per minute rate in INR' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  perMinCharge?: number;

  @ApiPropertyOptional({ description: 'Initial minimum fare in INR' })
  @IsNumber()
  @Min(0)
  @IsOptional()
  minimumFare?: number;
}
