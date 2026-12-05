import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DataSource } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { AuthService } from '../src/modules/identity/auth/auth.service.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import type { UserRole } from '../src/common/constants/index.js';

export interface E2eContext {
  app: NestExpressApplication;
  dataSource: DataSource;
  mailbox: InMemoryMailTransport;
  url: string;
}

export async function createE2eApp(): Promise<E2eContext> {
  const mailbox = new InMemoryMailTransport();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailTransport)
    .useValue(mailbox)
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }))
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.listen(0, '127.0.0.1');

  return {
    app,
    dataSource: app.get(DataSource),
    mailbox,
    url: await app.getUrl(),
  };
}

const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

export async function createCompany(
  ctx: E2eContext,
  label: string,
): Promise<Company> {
  const repo = ctx.dataSource.getRepository(Company);
  return repo.save(
    repo.create({
      name: `${label}-${runId}`,
      nameAr: label,
      nameEn: label,
      email: `${label}-${runId}@company.test`,
      phone: '000',
      whatsapp: '000',
      commercialRegisterNumber: `CR-${label}-${runId}`,
      country: 'EG',
      politicalManager: 'Manager',
      taxNumber: `TAX-${label}-${runId}`,
      legalEntityName: label,
      city: 'Cairo',
    }),
  );
}

export async function createUser(
  ctx: E2eContext,
  label: string,
  role: UserRole,
  companyId: string | null,
): Promise<User> {
  const repo = ctx.dataSource.getRepository(User);
  return repo.save(
    repo.create({
      name: label,
      email: `${label}-${runId}@user.test`,
      password: await ctx.app.get(PasswordHasher).hash('Passw0rd'),
      role,
      companyId,
      active: true,
    }),
  );
}

export async function tokensFor(
  ctx: E2eContext,
  user: User,
): Promise<{ accessToken: string; refreshToken: string }> {
  return ctx.app.get(AuthService).issueTokens(user);
}

export const waitFor = async <T>(
  check: () => Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
