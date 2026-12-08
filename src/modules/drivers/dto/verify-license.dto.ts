import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class VerifyLicenseDto {
  @ApiProperty({
    description: 'The Driving License Number to verify',
    example: 'DL1420110012345',
  })
  @IsNotEmpty()
  @IsString()
  @Matches(/^[A-Z]{2}[0-9]{2}[0-9]{4}[0-9]{7}$/, {
    message: 'Invalid Driving License format',
  })
  licenseNumber!: string;

  @ApiPropertyOptional({ description: 'Date of birth (YYYY-MM-DD); defaults to the saved one' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date of Birth must be in YYYY-MM-DD format.' })
  dob?: string;
}
