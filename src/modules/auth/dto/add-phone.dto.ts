import { Matches, Length, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AddPhoneDto {
  @ApiProperty({ example: '+919876543210' })
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'Enter a valid Indian mobile number' })
  phone!: string;

  @ApiProperty()
  @IsString()
  @Length(4, 8)
  otp!: string;
}
