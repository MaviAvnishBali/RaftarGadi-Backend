import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '@common/decorators';
import { Role } from '@common/enums';
import { AppTarget, AppVersionPolicy, AppVersionService, DriverAppSettings } from './app-version.service';

@ApiTags('App Config')
@Controller({ version: '1', path: 'app-config' })
export class AppVersionController {
  constructor(private readonly appVersionService: AppVersionService) {}

  @Public()
  @Get('version')
  @ApiOperation({ summary: 'Check minimum & latest app version for force/soft update' })
  @ApiQuery({ name: 'app', required: false, enum: ['customer', 'driver', 'admin'] })
  @ApiQuery({ name: 'version', required: false, example: '1.0.0' })
  @ApiQuery({ name: 'build', required: false, example: '1' })
  async checkVersion(
    @Query('app') app?: string,
    @Query('version') version?: string,
    @Query('build') build?: string,
  ) {
    return this.appVersionService.checkVersion(app, version, build);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Put('version')
  @ApiOperation({ summary: 'Update force/soft update version policy for an app (Admin)' })
  async updatePolicy(
    @Body() body: Partial<AppVersionPolicy> & { app: AppTarget },
  ) {
    const app: AppTarget =
      body.app === 'driver' || body.app === 'admin' ? body.app : 'customer';
    return this.appVersionService.updatePolicy(app, body);
  }

  @Public()
  @Get('driver-settings')
  @ApiOperation({ summary: 'Get global driver app settings (e.g. booking amount visibility)' })
  async getDriverSettings() {
    return this.appVersionService.getDriverSettings();
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Put('driver-settings')
  @ApiOperation({ summary: 'Update global driver app settings (Admin)' })
  async updateDriverSettings(@Body() body: Partial<DriverAppSettings>) {
    return this.appVersionService.updateDriverSettings(body);
  }
}
