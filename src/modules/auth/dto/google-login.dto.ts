import { IsString, IsNotEmpty, IsOptional, IsEnum } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '@common/enums';

export class GoogleLoginDto {
  @ApiProperty({ description: 'Google or Firebase ID token from Google Sign-In' })
  @IsNotEmpty()
  @IsString()
  idToken!: string;

  @ApiPropertyOptional({ enum: Role, default: Role.CUSTOMER })
  @IsOptional()
  @IsEnum(Role)
  role?: Role = Role.CUSTOMER;

  @ApiPropertyOptional({ description: 'Device information' })
  @IsOptional()
  @IsString()
  deviceInfo?: string;
}
