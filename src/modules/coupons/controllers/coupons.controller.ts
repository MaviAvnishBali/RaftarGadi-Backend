import { Controller, Post, Get, Body, Param, Query, Patch, Delete } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { CouponsService } from '../services/coupons.service';
import { CreateCouponDto } from '../dto/create-coupon.dto';
import { UpdateCouponDto } from '../dto/update-coupon.dto';
import { ValidateCouponDto } from '../dto/validate-coupon.dto';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { Roles, Permissions, CurrentUser } from '../../../common/decorators';
import { Role, Permission } from '../../../common/enums';
import { Throttle } from '@nestjs/throttler';

@ApiTags('Coupons')
@ApiBearerAuth('access-token')
@Controller({ version: '1', path: 'coupons' })
export class CouponsController {
  constructor(private readonly couponsService: CouponsService) {}

  @Post('validate')
  @Roles(Role.CUSTOMER)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Check a promo code' })
  async validateCoupon(@CurrentUser('sub') userId: string, @Body() dto: ValidateCouponDto) {
    return this.couponsService.validateForUser(userId, dto.code, dto.bookingAmount, dto.vehicleTypeId);
  }

  @Get('mine')
  @Roles(Role.CUSTOMER)
  @ApiOperation({ summary: 'Offers the signed-in customer can use' })
  async getMyOffers(@CurrentUser('sub') userId: string) {
    return this.couponsService.offersFor(userId);
  }

  @Get(':id/trips')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.COUPON_MANAGE)
  @ApiOperation({ summary: 'Bookings that used an offer' })
  async getTrips(@Param('id') id: string) {
    return this.couponsService.getTrips(id);
  }

  @Get()
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.COUPON_MANAGE)
  @ApiOperation({ summary: 'List all coupons' })
  async getCoupons(@Query() query: PaginationDto) {
    return this.couponsService.getCoupons(query);
  }

  @Post()
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.COUPON_MANAGE)
  @ApiOperation({ summary: 'Create a new coupon' })
  async createCoupon(@Body() dto: CreateCouponDto) {
    return this.couponsService.createCoupon(dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.COUPON_MANAGE)
  @ApiOperation({ summary: 'Update a coupon' })
  async updateCoupon(@Param('id') id: string, @Body() dto: UpdateCouponDto) {
    return this.couponsService.updateCoupon(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.COUPON_MANAGE)
  @ApiOperation({ summary: 'Deactivate a coupon' })
  async deactivateCoupon(@Param('id') id: string) {
    return this.couponsService.deactivateCoupon(id);
  }
}
