import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { UsersRepository } from '../repositories/users.repository';
import { UpdateUserDto } from '../dto/update-user.dto';
import { User } from '@prisma/client';
import { Role } from '@common/enums';
import { AppException } from '@common/exceptions';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async findById(id: string): Promise<User | null> {
    return this.usersRepository.findById(id);
  }

  async findByPhone(phone: string): Promise<User | null> {
    return this.usersRepository.findByPhone(phone);
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findByEmail(email);
  }

  async findOrCreateByPhone(phone: string, role: Role): Promise<User> {
    let user = await this.findByPhone(phone);
    this.assertRoleAllowed(role, user);
    if (!user) {
      user = await this.usersRepository.create({ phone, role });
    }
    return user;
  }

  async findOrCreateByGoogle(params: {
    email: string;
    name?: string;
    avatarUrl?: string;
    role: Role;
  }): Promise<User> {
    const email = params.email.trim().toLowerCase();
    let user = await this.findByEmail(email);
    this.assertRoleAllowed(params.role, user);
    if (!user) {
      const hash = crypto.createHash('sha256').update(email).digest('hex').slice(0, 16);
      const syntheticPhone = `g_${hash}`;
      user = await this.usersRepository.create({
        phone: syntheticPhone,
        email,
        name: params.name || 'Raftar User',
        avatarUrl: params.avatarUrl,
        isVerified: true,
        role: params.role,
      });
    } else {
      const patch: Record<string, any> = {};
      if (!user.name && params.name) patch.name = params.name;
      if (!user.avatarUrl && params.avatarUrl) patch.avatarUrl = params.avatarUrl;
      if (!user.isVerified) patch.isVerified = true;
      if (Object.keys(patch).length > 0) {
        user = await this.usersRepository.update(user.id, patch);
      }
    }
    return user;
  }

  /** Staff roles are assigned in the database only; a login request can never grant one. */
  private assertRoleAllowed(requested: Role, user: User | null): void {
    const staff: string[] = [Role.ADMIN, Role.SUPER_ADMIN];
    if (staff.includes(requested) && !(user && staff.includes(user.role))) {
      throw AppException.forbidden();
    }
  }

  async updateProfile(id: string, data: UpdateUserDto): Promise<User> {
    return this.usersRepository.update(id, data);
  }

  async setPhone(id: string, phone: string): Promise<void> {
    await this.usersRepository.update(id, { phone, isVerified: true });
  }

  async updateFcmToken(id: string, token: string): Promise<void> {
    await this.usersRepository.update(id, { fcmToken: token } as any);
  }

  async deactivateUser(id: string): Promise<void> {
    await this.usersRepository.update(id, { isActive: false } as any);
  }
}
