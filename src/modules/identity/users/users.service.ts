import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, FindOptionsWhere, EntityManager } from 'typeorm';
import { Outbox } from '@nestjs/outbox';
import { plainToInstance } from 'class-transformer';
import { PasswordHasher } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { UsersRepository } from './repository/users.repository.js';
import { userCreatedMessage } from './consumers/welcome-email.consumer.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserResponseDto } from './dto/user-response.dto.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import {
  isGlobalRole,
  GLOBAL_ROLES,
  type UserRole,
} from '../../../common/constants/index.js';
import { UserManagementPolicy } from './policies/user-management.policy.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

export interface UserManagementRequester {
  id: string;
  role: UserRole;
  companyId: string | null | undefined;
}

@Injectable()
export class UsersService {
  private readonly logger = new LoggerService('admin');

  constructor(
    private usersRepository: UsersRepository,
    private outbox: Outbox<EntityManager>,
    @InjectRepository(Company)
    private companyRepository: Repository<Company>,
    private socketGateway: SocketGateway,
    private passwordHasher: PasswordHasher,
    private authorization: AuthorizationService,
  ) {}

  async createUser(
    requesterRole: UserRole,
    requesterCompanyId: string | null | undefined,
    createUserDto: CreateUserDto,
    locale?: string,
  ): Promise<UserResponseDto> {
    const {
      role,
      companyId: bodyCompanyId,
      password,
      passwordConfirmation,
      ...rest
    } = createUserDto;

    if (password !== passwordConfirmation) {
      throw new BadRequestException(
        t('errors.user.passwordConfirmationMismatch'),
      );
    }

    if (
      !(await this.authorization.can(
        UserManagementPolicy,
        'grantRole',
        { role: requesterRole },
        role,
      ))
    ) {
      throw new ForbiddenException(t('errors.user.onlySuperAdminCreatesAdmin'));
    }

    let companyIdToUse: string | null = null;
    const isRequesterGlobal = isGlobalRole(requesterRole);

    if (isRequesterGlobal) {
      if ((GLOBAL_ROLES as readonly string[]).includes(role)) {
        companyIdToUse = null;
      } else {
        if (!bodyCompanyId) {
          throw new BadRequestException(t('errors.user.companyIdRequired'));
        }
        companyIdToUse = bodyCompanyId;
      }
    } else {
      if (!requesterCompanyId) {
        throw new BadRequestException(t('errors.user.companyContextRequired'));
      }
      companyIdToUse = requesterCompanyId;
    }

    if (companyIdToUse) {
      const company = await this.companyRepository.findOne({
        where: { id: companyIdToUse },
      });
      if (!company) {
        throw new NotFoundException(t('errors.company.notFound'));
      }
    }

    if (!rest.email) {
      throw new BadRequestException(t('errors.user.emailRequired'));
    }

    const existingEmail = await this.usersRepository.findByEmail(rest.email);
    if (existingEmail) {
      throw new BadRequestException(t('errors.user.emailExists'));
    }

    const userData: Partial<User> = {
      ...rest,
      role,
      companyId: companyIdToUse,
      password: await this.passwordHasher.hash(password),
    };

    const newUser = await this.usersRepository
      .createUserWithJobId(userData, (manager, created) =>
        this.outbox.add(manager, userCreatedMessage(created.id, locale)),
      )
      .catch((error: unknown) => {
        // A concurrent request can take the email between the check above and the insert.
        if (this.usersRepository.violatedUniqueProperty(error) === 'email') {
          throw new BadRequestException(t('errors.user.emailExists'));
        }
        throw error;
      });
    this.outbox.notify();

    this.logger.info('User created', {
      userId: newUser.id,
      companyId: companyIdToUse,
      role: role,
      jobId: newUser.jobId,
    });

    return plainToInstance(UserResponseDto, newUser, {
      excludeExtraneousValues: true,
    });
  }

  async getUsers(
    requesterRole: string,
    requesterCompanyId: string | null | undefined,
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    const isGlobal = isGlobalRole(requesterRole);
    const companyId = isGlobal ? null : requesterCompanyId;

    return this.usersRepository.findAndPaginateUsers(query, companyId);
  }

  async getUser(
    id: string,
    requesterRole: string,
    requesterCompanyId: string | null | undefined,
  ): Promise<UserResponseDto> {
    const user = await this.findScopedUser(
      id,
      requesterRole,
      requesterCompanyId,
    );

    this.logger.info('Fetched user', { id });

    return plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
  }

  async updateUserRole(
    id: string,
    updateUserDto: UpdateUserDto,
    requester: UserManagementRequester,
  ): Promise<UserResponseDto> {
    if (!updateUserDto.role) {
      throw new BadRequestException(t('errors.user.roleRequired'));
    }

    if (
      !(await this.authorization.can(
        UserManagementPolicy,
        'grantRole',
        requester,
        updateUserDto.role,
      ))
    ) {
      throw new ForbiddenException(t('errors.user.onlySuperAdminAssignsAdmin'));
    }

    const user = await this.findManageableUser(id, requester);

    const { role, companyId, position } = updateUserDto;
    const leavesGlobalScope = isGlobalRole(user.role) && !isGlobalRole(role);
    const entersGlobalScope = !isGlobalRole(user.role) && isGlobalRole(role);
    if (companyId && !leavesGlobalScope) {
      throw new BadRequestException(t('errors.user.companyIdNotAllowed'));
    }
    if (leavesGlobalScope && !companyId) {
      throw new BadRequestException(t('errors.user.companyIdRequiredForRole'));
    }

    const roleChanged = user.role !== role;
    let updatedUser: User | null = user;
    if (leavesGlobalScope || entersGlobalScope) {
      // Global roles have no company: the company and its job id change with the role.
      updatedUser = await this.usersRepository.changeRoleAndCompany(
        user.id,
        role,
        leavesGlobalScope ? companyId! : null,
        position,
      );
    } else if (position !== undefined) {
      // Not the role, which is unchanged here: another request may have changed it since the read.
      updatedUser = await this.usersRepository.update(user.id, { position });
    }
    if (!updatedUser) {
      throw new NotFoundException(t('errors.user.notFound'));
    }
    if (roleChanged) {
      // Sockets joined their role room at connection; reconnecting joins the new one.
      this.socketGateway.disconnectUser(user.id);
    }

    this.logger.info('User role updated', {
      id,
      role,
      companyId: updatedUser.companyId,
    });
    return plainToInstance(UserResponseDto, updatedUser, {
      excludeExtraneousValues: true,
    });
  }

  async deactivateUser(
    id: string,
    requester: UserManagementRequester,
  ): Promise<void> {
    const user = await this.findManageableUser(id, requester);

    await this.usersRepository.deactivate(user.id);
    this.socketGateway.disconnectUser(user.id);

    this.logger.info('User deactivated', { id });
  }

  async activateUser(
    id: string,
    requester: UserManagementRequester,
  ): Promise<void> {
    const user = await this.findManageableUser(id, requester);

    await this.usersRepository.update(user.id, { active: true });

    this.logger.info('User activated', { id });
  }

  private async findScopedUser(
    id: string,
    requesterRole: string,
    requesterCompanyId: string | null | undefined,
  ): Promise<User> {
    let user: User | null;
    if (isGlobalRole(requesterRole)) {
      user = await this.usersRepository.findOne(id);
    } else {
      if (!requesterCompanyId) {
        throw new ForbiddenException(t('errors.user.companyContextMissing'));
      }
      const whereCondition: FindOptionsWhere<User> = {
        id,
        companyId: requesterCompanyId,
      };
      user = await this.usersRepository.findOneByCondition(whereCondition);
    }

    if (!user) {
      throw new NotFoundException(t('errors.user.notFound'));
    }

    return user;
  }

  private async findManageableUser(
    id: string,
    requester: UserManagementRequester,
  ): Promise<User> {
    const user = await this.findScopedUser(
      id,
      requester.role,
      requester.companyId,
    );

    if (
      !(await this.authorization.can(
        UserManagementPolicy,
        'manage',
        requester,
        user,
      ))
    ) {
      throw new ForbiddenException(
        user.id === requester.id
          ? t('errors.user.cannotChangeOwnAccount')
          : t('errors.user.onlySuperAdminManagesAdmins'),
      );
    }

    return user;
  }
}
