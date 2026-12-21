import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { Repository } from 'typeorm';
import { User } from '../../modules/identity/entities/user.entity.js';
import { RefreshToken } from '../../modules/identity/entities/refresh-token.entity.js';
import { superAdminSeedConfig } from '../../config/seed.config.js';
import { violatedUniqueProperty } from '../../common/utils/unique-violation.util.js';

export interface SeedResult {
  status: 'created' | 'exists' | 'inactive' | 'reactivated';
  userId: string;
}

@Injectable()
export class SuperAdminSeeder {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly passwordHasher: PasswordHasher,
    private readonly configService: ConfigService,
  ) {}

  // Creates the super admin once; an existing one is left as it is, password included. Only an
  // explicit reactivate brings back a deactivated one: deactivating it may have been deliberate.
  async run({ reactivate = false } = {}): Promise<SeedResult> {
    const config = superAdminSeedConfig(this.configService);

    const existing = await this.findSuperAdmin();
    if (existing?.active) {
      return { status: 'exists', userId: existing.id };
    }
    if (existing) {
      return reactivate
        ? this.reactivate(existing.id)
        : { status: 'inactive', userId: existing.id };
    }
    if (await this.users.existsBy({ email: config.email })) {
      throw new Error(
        'SUPER_ADMIN_EMAIL belongs to an existing user who is not the super admin',
      );
    }

    const superAdmin = this.users.create({
      name: config.name,
      email: config.email,
      password: await this.passwordHasher.hash(config.password),
      role: 'super-admin',
      active: true,
      companyId: null,
    });

    try {
      await this.users.save(superAdmin);
    } catch (error) {
      // A seed running at the same time inserted it first.
      const created =
        violatedUniqueProperty(error, this.users.metadata) === 'email' &&
        (await this.findSuperAdmin());
      if (!created) {
        throw error;
      }
      return { status: 'exists', userId: created.id };
    }
    return { status: 'created', userId: superAdmin.id };
  }

  // Sign-ins from before the deactivation are revoked: only a new log-in works afterwards.
  private async reactivate(userId: string): Promise<SeedResult> {
    await this.users.manager.transaction(async (manager) => {
      await manager.update(User, { id: userId }, { active: true });
      await manager.update(RefreshToken, { userId }, { revoked: true });
    });
    return { status: 'reactivated', userId };
  }

  private findSuperAdmin(): Promise<User | null> {
    return this.users.findOne({
      where: { role: 'super-admin' },
      select: { id: true, active: true },
    });
  }
}
