import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { Role } from '../../common/enums';
import { CreateIncentivePlanDto, IncentivesService } from './incentives.service';

@ApiTags('Incentives')
@ApiBearerAuth('access-token')
@Controller({ path: 'incentives', version: '1' })
export class IncentivesController {
  constructor(private readonly incentivesService: IncentivesService) {}

  @Roles(Role.DRIVER)
  @Get('my-progress')
  @ApiOperation({ summary: 'Get active trip-target incentives and driver progress' })
  async getMyProgress(@CurrentUser('sub') userId: string) {
    return this.incentivesService.getDriverIncentives(userId);
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('plans')
  @ApiOperation({ summary: 'Admin list all incentive plans' })
  async listPlans() {
    return this.incentivesService.listPlans();
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Post('plans')
  @ApiOperation({ summary: 'Admin create trip-target incentive plan' })
  async createPlan(@Body() body: CreateIncentivePlanDto) {
    return this.incentivesService.createPlan(body);
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Patch('plans/:id')
  @ApiOperation({ summary: 'Admin toggle incentive plan active state' })
  async togglePlan(@Param('id') id: string, @Body('isActive') isActive: boolean) {
    return this.incentivesService.togglePlan(id, Boolean(isActive));
  }
}
