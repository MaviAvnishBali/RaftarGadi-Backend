import {
  IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum DiscountType {
  PERCENTAGE = 'PERCENTAGE',
  FLAT = 'FLAT',
}

export class CreateCouponDto {
  @ApiProperty({ example: 'FIRSTRIDE' })
  @Matches(/^[A-Za-z0-9]{3,20}$/, { message: 'Code must be 3-20 letters or numbers' })
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: DiscountType })
  @IsEnum(DiscountType)
  discountType!: DiscountType;

  @ApiProperty({ example: 100 })
  @IsNumber()
  @Min(1)
  discountValue!: number;

  @ApiPropertyOptional({ description: 'Required for percentage offers' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  maxDiscount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  minBookingAmount?: number;

  @ApiPropertyOptional({ description: 'Uses across all customers' })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUses?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  firstRideOnly?: boolean;

  @ApiPropertyOptional({ description: 'Total money the offer may give away' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  budget?: number;

  @ApiPropertyOptional({ description: 'Empty means every vehicle type' })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  vehicleTypeIds?: string[];

  @ApiProperty()
  @IsDateString()
  validFrom!: string;

  @ApiProperty()
  @IsDateString()
  validTo!: string;
}
