import { Controller, Post, Get, Body, Param, Query, Headers, UseGuards, ParseUUIDPipe, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiConsumes } from '@nestjs/swagger';
import { BookingsService } from '../services/bookings.service';
import { CreateBookingDto } from '../dto/create-booking.dto';
import { BookingQueryDto } from '../dto/booking-query.dto';
import { AdminBookingQueryDto } from '../dto/admin-booking-query.dto';
import { CancelBookingDto } from '../dto/cancel-booking.dto';
import { CompleteTripDto, StartTripDto } from '../dto/complete-trip.dto';
import { Role, Permission } from '../../../common/enums';
import { Roles, Permissions, CurrentUser, JwtPayload } from '../../../common/decorators';
import { QuoteBookingDto } from '../dto/quote-booking.dto';
import { Throttle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { DeliveryProofService } from '../services/delivery-proof.service';
import { MAX_PHOTO_BYTES } from '../../../common/private-photos';

@ApiTags('Bookings')
@ApiBearerAuth('access-token')
@Controller({ path: 'bookings', version: '1' })
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly proofService: DeliveryProofService,
  ) {}

  @Post('quote')
  @Roles(Role.CUSTOMER)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  async quote(@CurrentUser('sub') userId: string, @Body() dto: QuoteBookingDto) {
    return this.bookingsService.quote(userId, dto);
  }

  @Post()
  @Roles(Role.CUSTOMER, Role.DRIVER, Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.BOOKING_CREATE)
  async createBooking(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateBookingDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.bookingsService.createBooking(user.sub, dto, idempotencyKey);
  }

  @Get()
  @Roles(Role.CUSTOMER, Role.DRIVER, Role.ADMIN, Role.SUPER_ADMIN)
  async getCustomerBookings(@CurrentUser() user: JwtPayload, @Query() query: BookingQueryDto) {
    return this.bookingsService.getCustomerBookings(user.sub, query);
  }

  @Get('driver')
  @Roles(Role.DRIVER)
  async getDriverBookings(@CurrentUser() user: JwtPayload, @Query() query: BookingQueryDto) {
    return this.bookingsService.getDriverBookings(user.sub, query);
  }

  @Get('all')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  async getAllBookings(@Query() query: AdminBookingQueryDto) {
    return this.bookingsService.getAllBookings(query);
  }

  @Get('stats')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  async getBookingStats() {
    return this.bookingsService.getBookingStats();
  }

  @Get(':id')
  async getBookingById(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.bookingsService.findForUser(id, user.sub, user.role);
  }

  @Post(':id/cancel')
  async cancelBooking(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBooking(id, user.sub, user.role, dto.reason);
  }

  @Post('simulate-order')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Simulate an incoming order for online driver' })
  async simulateOrder(@CurrentUser('sub') userId: string) {
    return this.bookingsService.simulateOrder(userId);
  }

  @Post(':id/accept')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Accept incoming order' })
  async acceptBooking(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.bookingsService.driverAcceptBooking(id, userId);
  }

  @Post(':id/arrived')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Driver arrived at pickup' })
  async driverArrived(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.bookingsService.driverArrived(id, userId);
  }

  @Post(':id/start')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Start delivery trip' })
  async startTrip(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto?: StartTripDto,
  ) {
    return this.bookingsService.startTrip(id, userId, dto?.otp);
  }

  @Post(':id/proof')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Upload the delivery photo' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } }))
  uploadProof(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('sub') userId: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.proofService.upload(id, userId, file?.buffer);
  }

  @Get(':id/proof')
  @Roles(Role.CUSTOMER, Role.DRIVER, Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'View the delivery photo' })
  async proofFile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: Role,
    @Res() res: Response,
  ) {
    const isStaff = role === Role.ADMIN || role === Role.SUPER_ADMIN;
    const fileName = await this.proofService.fileFor(id, userId, isStaff);
    res.sendFile(fileName, {
      root: this.proofService.directory,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  @Post(':id/complete')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Complete delivery trip' })
  async completeTrip(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto?: CompleteTripDto,
  ) {
    return this.bookingsService.completeTrip(
      id,
      userId,
      dto?.actualDistanceKm,
      dto?.actualDurationMin,
    );
  }
}
