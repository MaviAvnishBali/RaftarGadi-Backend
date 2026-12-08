import { Injectable } from '@nestjs/common';
import { PrismaService } from '@database/prisma.service';
import { User, Prisma } from '@prisma/client';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findByPhone(phone: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { phone } });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { email } });
  }

  async create(data: Prisma.UserCreateInput): Promise<User> {
    // A customer needs a profile row from signup: admin lists and wallets read that table.
    return this.prisma.user.create({
      data: data.role === 'CUSTOMER' ? { ...data, customer: { create: {} } } : data,
    });
  }

  async update(id: string, data: Prisma.UserUpdateInput): Promise<User> {
    return this.prisma.user.update({ where: { id }, data });
  }
}
