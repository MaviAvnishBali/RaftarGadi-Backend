import { Controller, Get, Post, Put, Patch, Body, Param, Query, ParseUUIDPipe, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiConsumes } from '@nestjs/swagger';
import { DriversService } from '../services/drivers.service';
import { RegisterDriverDto } from '../dto/register-driver.dto';
import { UpdateDriverDto } from '../dto/update-driver.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { DriverDocumentsService } from '../services/driver-documents.service';
import { MAX_PHOTO_BYTES } from '../../../common/private-photos';
import { ReviewDocumentDto } from '../dto/review-document.dto';
import { UploadDocumentDto } from '../dto/upload-document.dto';
import { DriverQueryDto } from '../dto/driver-query.dto';
import { VerifyLicenseDto } from '../dto/verify-license.dto';
import { SubmitKycDto } from '../dto/submit-kyc.dto';
import { Roles, Permissions, CurrentUser } from '../../../common/decorators';
import { Role, Permission } from '../../../common/enums';

@ApiTags('Drivers')
@ApiBearerAuth('access-token')
@Controller({ path: 'drivers', version: '1' })
export class DriversController {
  constructor(
    private readonly driversService: DriversService,
    private readonly documentsService: DriverDocumentsService,
  ) {}

  @Post('register')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Register as driver' })
  registerDriver(@CurrentUser('sub') userId: string, @Body() dto: RegisterDriverDto) {
    return this.driversService.registerDriver(userId, dto);
  }

  @Get('profile')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Get own driver profile' })
  getProfile(@CurrentUser('sub') userId: string) {
    return this.driversService.getProfile(userId);
  }

  @Get('dashboard')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Get driver home dashboard data' })
  getDashboard(@CurrentUser('sub') userId: string) {
    return this.driversService.getDashboard(userId);
  }

  @Patch('profile')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Update driver profile' })
  updateProfile(@CurrentUser('sub') userId: string, @Body() dto: UpdateDriverDto) {
    return this.driversService.updateProfile(userId, dto);
  }

  @Put('me/home-location')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Save driver home location for Go Home mode' })
  updateHomeLocation(
    @CurrentUser('sub') userId: string,
    @Body() body: { homeAddress: string; homeLat: number; homeLng: number },
  ) {
    return this.driversService.updateHomeLocation(userId, body);
  }

  @Patch('me/go-home-mode')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Toggle driver Go Home dispatch mode' })
  setGoHomeMode(
    @CurrentUser('sub') userId: string,
    @Body('enabled') enabled: boolean,
  ) {
    return this.driversService.setGoHomeMode(userId, Boolean(enabled));
  }

  @Post('go-online')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Go online' })
  async goOnline(@CurrentUser('sub') userId: string) {
    return this.driversService.goOnline(userId);
  }

  @Post('go-offline')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Go offline' })
  async goOffline(@CurrentUser('sub') userId: string) {
    return this.driversService.goOffline(userId);
  }

  @Post('documents')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Upload a document photo' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } }))
  uploadDocument(
    @CurrentUser('sub') userId: string,
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.documentsService.upload(userId, dto.documentType, file?.buffer);
  }

  @Get('documents/:documentId/file')
  @Roles(Role.DRIVER, Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'View a document photo' })
  async documentFile(
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: Role,
    @Res() res: Response,
  ) {
    const isStaff = role === Role.ADMIN || role === Role.SUPER_ADMIN;
    const fileName = await this.documentsService.fileFor(documentId, userId, isStaff);
    res.sendFile(fileName, {
      root: this.documentsService.directory,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  @Patch('documents/:documentId')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.DRIVER_APPROVE)
  @ApiOperation({ summary: 'Approve or reject a document' })
  reviewDocument(
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: ReviewDocumentDto,
  ) {
    return this.documentsService.review(documentId, dto);
  }

  @Post('verify-license')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Verify and save driving license' })
  verifyLicense(@CurrentUser('sub') userId: string, @Body() dto: VerifyLicenseDto) {
    return this.driversService.verifyAndSaveLicense(userId, dto.licenseNumber, dto.dob);
  }

  @Post('kyc-details')
  @Roles(Role.DRIVER)
  @ApiOperation({ summary: 'Submit driving license and Aadhaar details for KYC' })
  submitKyc(@CurrentUser('sub') userId: string, @Body() dto: SubmitKycDto) {
    return this.driversService.submitKycDetails(userId, dto);
  }

  @Get()
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'List all drivers' })
  findAll(@Query() query: DriverQueryDto) {
    return this.driversService.findAll(query);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Get driver by id' })
  findById(@Param('id') id: string) {
    return this.driversService.findById(id);
  }

  @Get(':id/verification')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Check licence and vehicle against government records (ULIP)' })
  verification(@Param('id') id: string) {
    return this.driversService.getGovernmentVerification(id);
  }

  @Post(':id/approve')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.DRIVER_APPROVE)
  @ApiOperation({ summary: 'Approve driver KYC' })
  approveDriver(@Param('id') id: string) {
    return this.driversService.approveDriver(id);
  }

  @Post(':id/suspend')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Permissions(Permission.DRIVER_SUSPEND)
  @ApiOperation({ summary: 'Suspend driver' })
  suspendDriver(@Param('id') id: string, @Body('reason') reason: string) {
    return this.driversService.suspendDriver(id, reason);
  }
}
