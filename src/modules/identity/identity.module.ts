import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { CompaniesModule } from './companies/companies.module.js';
import { PasswordModule } from './password/password.module.js';
import { ProfileModule } from './profile/profile.module.js';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    CompaniesModule,
    PasswordModule,
    ProfileModule,
  ],
})
export class IdentityModule {}
