import { Controller, Post, Get, Body, Param, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { WalletsService } from '../services/wallets.service';
import { WalletQueryDto } from '../dto/wallet-query.dto';
import { WalletOperationDto } from '../dto/wallet-operation.dto';
import { Roles, CurrentUser } from '../../../common/decorators';
import { Role } from '../../../common/enums';

@ApiTags('Wallets')
@ApiBearerAuth('access-token')
@Controller({ path: 'wallets', version: '1' })
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Roles(Role.DRIVER)
  @Get('my-wallet')
  @ApiOperation({ summary: 'Get current driver wallet' })
  async getMyWallet(@CurrentUser('sub') driverId: string) {
    return this.walletsService.getOrCreateWallet(driverId);
  }

  @Roles(Role.DRIVER)
  @Get('my-wallet/transactions')
  @ApiOperation({ summary: 'Get current driver wallet transactions' })
  async getMyTransactions(@CurrentUser('sub') driverId: string, @Query() query: WalletQueryDto) {
    const wallet = await this.walletsService.getOrCreateWallet(driverId);
    return this.walletsService.getTransactions(wallet.id, query);
  }

  @Roles(Role.DRIVER)
  @Post('withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request instant withdrawal' })
  async requestWithdrawal(@CurrentUser('sub') driverId: string, @Body() dto: WalletOperationDto) {
    return this.walletsService.processWithdrawal(driverId, dto.amount, {
      upiId: dto.upiId,
      bankAccount: dto.bankAccount,
      instant: dto.instant,
    });
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('admin/drivers')
  @ApiOperation({ summary: 'Admin list all driver wallets' })
  async listDriverWallets() {
    return this.walletsService.listDriverWallets();
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('driver/:driverId')
  @ApiOperation({ summary: 'Admin view driver wallet' })
  async getDriverWallet(@Param('driverId') driverId: string) {
    return this.walletsService.getOrCreateWallet(driverId);
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('driver/:driverId/transactions')
  @ApiOperation({ summary: 'Admin view driver wallet transactions' })
  async getDriverTransactions(@Param('driverId') driverId: string, @Query() query: WalletQueryDto) {
    const wallet = await this.walletsService.getOrCreateWallet(driverId);
    return this.walletsService.getTransactions(wallet.id, query);
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Post('driver/:driverId/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin credit or debit driver wallet' })
  async adjustDriverWallet(
    @Param('driverId') driverId: string,
    @Body() dto: WalletOperationDto,
  ) {
    return this.walletsService.adjustDriverWallet(
      driverId,
      dto.amount,
      dto.type || 'CREDIT',
      dto.description || 'Admin adjustment',
    );
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('admin/customers')
  @ApiOperation({ summary: 'Admin list all customer wallets' })
  async listCustomerWallets() {
    return this.walletsService.listCustomerWallets();
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Get('customer/:customerId/transactions')
  @ApiOperation({ summary: 'Admin view customer wallet & transactions' })
  async getCustomerTransactions(
    @Param('customerId') customerId: string,
    @Query() query: WalletQueryDto,
  ) {
    return this.walletsService.getCustomerTransactions(customerId, query);
  }

  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @Post('customer/:customerId/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin credit or debit customer wallet' })
  async adjustCustomerWallet(
    @Param('customerId') customerId: string,
    @Body() dto: WalletOperationDto,
  ) {
    return this.walletsService.adjustCustomerWallet(
      customerId,
      dto.amount,
      dto.type || 'CREDIT',
      dto.description || 'Admin adjustment',
    );
  }
}
