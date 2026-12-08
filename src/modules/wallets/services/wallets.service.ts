import { WalletTransactionType } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { WalletsRepository } from '../repositories/wallets.repository';

import { AppException } from '../../../common/exceptions/app.exception';
import { WalletQueryDto } from '../dto/wallet-query.dto';

@Injectable()
export class WalletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly walletsRepo: WalletsRepository,
  ) {}

  private round(value: number): number {
    return Math.round(value * 100) / 100;
  }

  async resolveDriverId(id: string): Promise<string> {
    const driverById = await this.prisma.driver.findUnique({ where: { id } });
    if (driverById) return driverById.id;
    const driverByUser = await this.prisma.driver.findUnique({ where: { userId: id } });
    if (driverByUser) return driverByUser.id;
    throw new AppException('ERROR', 'Driver not found', 404);
  }

  async getOrCreateWallet(driverIdOrUserId: string) {
    const resolvedDriverId = await this.resolveDriverId(driverIdOrUserId);
    let wallet = await this.walletsRepo.getWalletByDriverId(resolvedDriverId);
    if (!wallet) {
      wallet = await this.walletsRepo.createWallet(resolvedDriverId);
    }
    return wallet;
  }

  async getWallet(driverIdOrUserId: string) {
    const resolvedDriverId = await this.resolveDriverId(driverIdOrUserId);
    const wallet = await this.walletsRepo.getWalletByDriverId(resolvedDriverId);
    if (!wallet) throw new AppException('ERROR', 'Wallet not found', 404);
    return wallet;
  }

  async getBalance(driverId: string): Promise<number> {
    const wallet = await this.getWallet(driverId);
    return Number(wallet.balance);
  }

  async creditEarning(
    driverId: string,
    bookingId: string,
    amount: number,
    description: string,
    idempotencyKey?: string,
  ) {
    amount = this.round(amount);
    const wallet = await this.getOrCreateWallet(driverId);

    return this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: amount },
          totalEarned: { increment: amount },
        },
      });

      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.TRIP_EARNING,
          amount,
          balanceAfter: updatedWallet.balance,
          description,
          referenceId: bookingId,
          idempotencyKey,
        },
      });
    });
  }

  async deductCommission(driverId: string, bookingId: string, amount: number, description: string) {
    amount = this.round(amount);
    const wallet = await this.getWallet(driverId);

    return this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: amount } },
      });

      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.PLATFORM_COMMISSION,
          amount: -amount,
          balanceAfter: updatedWallet.balance,
          description,
          referenceId: bookingId,
        },
      });
    });
  }

  async addBonus(driverId: string, amount: number, description: string) {
    amount = this.round(amount);
    const wallet = await this.getOrCreateWallet(driverId);

    return this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: amount },
          totalEarned: { increment: amount },
        },
      });

      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.BONUS,
          amount,
          balanceAfter: updatedWallet.balance,
          description,
        },
      });
    });
  }

  async applyPenalty(driverId: string, amount: number, description: string) {
    amount = this.round(amount);
    const wallet = await this.getWallet(driverId);

    return this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: amount } },
      });

      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.PENALTY,
          amount: -amount,
          balanceAfter: updatedWallet.balance,
          description,
        },
      });
    });
  }

  async processWithdrawal(
    driverId: string,
    amount: number,
    opts?: { upiId?: string; bankAccount?: string; instant?: boolean },
  ) {
    amount = this.round(amount);
    if (amount < 100) {
      throw new AppException('BAD_REQUEST', 'Minimum instant withdrawal amount is ₹100', 400);
    }
    if (amount > 25000) {
      throw new AppException('BAD_REQUEST', 'Maximum single instant withdrawal is ₹25,000', 400);
    }

    const wallet = await this.getOrCreateWallet(driverId);
    const targetUpi = opts?.upiId?.trim() || wallet.upiId || undefined;
    const targetBank = opts?.bankAccount?.trim() || wallet.bankAccount || undefined;

    if (!targetUpi && !targetBank) {
      throw new AppException('BAD_REQUEST', 'Please provide a UPI ID or Bank Account for instant payout', 400);
    }

    const payoutLabel = targetUpi ? `UPI (${targetUpi})` : `Bank (${targetBank})`;
    const modeLabel = opts?.instant === false ? 'Standard Payout' : 'Instant Payout';

    return this.prisma.$transaction(async (tx) => {
      // Atomic conditional update: only decrement if balance is strictly greater than or equal to amount
      const updateResult = await tx.driverWallet.updateMany({
        where: {
          id: wallet.id,
          balance: { gte: amount },
        },
        data: {
          balance: { decrement: amount },
          totalWithdrawn: { increment: amount },
          ...(opts?.upiId?.trim() ? { upiId: opts.upiId.trim() } : {}),
          ...(opts?.bankAccount?.trim() ? { bankAccount: opts.bankAccount.trim() } : {}),
        },
      });

      if (updateResult.count === 0) {
        throw new AppException('ERROR', 'Insufficient balance or concurrent withdrawal in progress', 400);
      }

      const updatedWallet = await tx.driverWallet.findUnique({
        where: { id: wallet.id },
      });

      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.WITHDRAWAL,
          amount: -amount,
          balanceAfter: updatedWallet ? updatedWallet.balance : 0,
          description: `${modeLabel} to ${payoutLabel}`,
        },
      });
    });
  }

  async listDriverWallets() {
    const drivers = await this.prisma.driver.findMany({
      include: {
        user: { select: { id: true, name: true, phone: true, email: true } },
        wallet: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return drivers.map((d) => ({
      driverId: d.id,
      name: d.aadhaarName || d.user?.name || 'Driver',
      phone: d.user?.phone || '',
      kycStatus: d.kycStatus,
      balance: d.wallet?.balance ?? 0,
      totalEarned: d.wallet?.totalEarned ?? 0,
      totalWithdrawn: d.wallet?.totalWithdrawn ?? 0,
      upiId: d.wallet?.upiId ?? null,
      bankAccount: d.wallet?.bankAccount ?? null,
      walletId: d.wallet?.id ?? null,
    }));
  }

  async adjustDriverWallet(
    driverId: string,
    amount: number,
    type: 'CREDIT' | 'DEBIT',
    description: string,
  ) {
    amount = this.round(amount);
    if (amount <= 0) {
      throw new AppException('BAD_REQUEST', 'Adjustment amount must be greater than zero', 400);
    }
    const wallet = await this.getOrCreateWallet(driverId);

    return this.prisma.$transaction(async (tx) => {
      if (type === 'DEBIT') {
        const res = await tx.driverWallet.updateMany({
          where: { id: wallet.id, balance: { gte: amount } },
          data: { balance: { decrement: amount } },
        });
        if (res.count === 0) {
          throw new AppException('BAD_REQUEST', 'Insufficient driver wallet balance for debit', 400);
        }
        const updated = await tx.driverWallet.findUnique({ where: { id: wallet.id } });
        return tx.walletTransaction.create({
          data: {
            walletId: wallet.id,
            type: WalletTransactionType.ADJUSTMENT,
            amount: -amount,
            balanceAfter: updated ? updated.balance : 0,
            description: description || 'Admin Debit Adjustment',
          },
        });
      }

      const updated = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: amount },
          totalEarned: { increment: amount },
        },
      });
      return tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.ADJUSTMENT,
          amount,
          balanceAfter: updated.balance,
          description: description || 'Admin Credit Adjustment',
        },
      });
    });
  }

  async listCustomerWallets() {
    const customers = await this.prisma.customer.findMany({
      include: {
        user: { select: { id: true, name: true, phone: true, email: true } },
        wallet: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return customers.map((c) => ({
      customerId: c.id,
      name: c.user?.name || 'Customer',
      phone: c.user?.phone || '',
      email: c.user?.email || '',
      balance: c.wallet?.balance ?? 0,
      totalCredited: c.wallet?.totalCredited ?? 0,
      totalSpent: c.wallet?.totalSpent ?? 0,
      walletId: c.wallet?.id ?? null,
    }));
  }

  async getOrCreateCustomerWallet(customerIdOrUserId: string) {
    const byId = await this.prisma.customer.findUnique({ where: { id: customerIdOrUserId } });
    const customer =
      byId ?? (await this.prisma.customer.findUnique({ where: { userId: customerIdOrUserId } }));
    if (!customer) throw new AppException('NOT_FOUND', 'Customer not found', 404);

    let wallet = await this.prisma.customerWallet.findUnique({
      where: { customerId: customer.id },
    });
    if (!wallet) {
      wallet = await this.prisma.customerWallet.create({
        data: { customerId: customer.id, balance: 0, totalCredited: 0, totalSpent: 0 },
      });
    }
    return wallet;
  }

  async getCustomerTransactions(customerId: string, query: WalletQueryDto) {
    const wallet = await this.getOrCreateCustomerWallet(customerId);
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.customerWalletTransaction.findMany({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.customerWalletTransaction.count({ where: { walletId: wallet.id } }),
    ]);
    return { wallet, items, total, page, limit };
  }

  async adjustCustomerWallet(
    customerId: string,
    amount: number,
    type: 'CREDIT' | 'DEBIT',
    description: string,
  ) {
    amount = this.round(amount);
    if (amount <= 0) {
      throw new AppException('BAD_REQUEST', 'Adjustment amount must be greater than zero', 400);
    }
    const wallet = await this.getOrCreateCustomerWallet(customerId);

    return this.prisma.$transaction(async (tx) => {
      if (type === 'DEBIT') {
        const res = await tx.customerWallet.updateMany({
          where: { id: wallet.id, balance: { gte: amount } },
          data: {
            balance: { decrement: amount },
            totalSpent: { increment: amount },
          },
        });
        if (res.count === 0) {
          throw new AppException('BAD_REQUEST', 'Insufficient customer wallet balance for debit', 400);
        }
        const updated = await tx.customerWallet.findUnique({ where: { id: wallet.id } });
        return tx.customerWalletTransaction.create({
          data: {
            walletId: wallet.id,
            type: WalletTransactionType.ADJUSTMENT,
            amount: -amount,
            balanceAfter: updated ? updated.balance : 0,
            description: description || 'Admin Debit Adjustment',
          },
        });
      }

      const updated = await tx.customerWallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: amount },
          totalCredited: { increment: amount },
        },
      });
      return tx.customerWalletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.ADJUSTMENT,
          amount,
          balanceAfter: updated.balance,
          description: description || 'Admin Credit Adjustment',
        },
      });
    });
  }

  async getTransactions(walletId: string, query: WalletQueryDto) {
    return this.walletsRepo.getTransactions(walletId, query);
  }

  async processBookingEarning(
    bookingId: string,
    driverId: string,
    fareAmount: number,
    commissionPercent: number,
  ) {
    fareAmount = this.round(fareAmount);
    const commission = this.round(fareAmount * (commissionPercent / 100));
    const wallet = await this.getOrCreateWallet(driverId);

    await this.prisma.$transaction(async (tx) => {
      let updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: fareAmount },
          totalEarned: { increment: fareAmount },
        },
      });

      await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.TRIP_EARNING,
          amount: fareAmount,
          balanceAfter: updatedWallet.balance,
          description: 'Trip Earning',
          referenceId: bookingId,
        },
      });

      updatedWallet = await tx.driverWallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: commission } },
      });

      await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.PLATFORM_COMMISSION,
          amount: -commission,
          balanceAfter: updatedWallet.balance,
          description: 'Trip Commission',
          referenceId: bookingId,
        },
      });
    });
  }
}
