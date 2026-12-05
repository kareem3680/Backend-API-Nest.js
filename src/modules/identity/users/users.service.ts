import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, FindOptionsWhere, EntityManager } from 'typeorm';
import { Outbox } from '@nestjs/outbox';
import { plainToInstance } from 'class-transformer';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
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
    private tokenService: TokenService,
    private passwordHasher: PasswordHasher,
    private authorization: AuthorizationService,
  ) {}

  async createUser(
    requesterRole: UserRole,
    requesterCompanyId: string | null | undefined,
    createUserDto: CreateUserDto,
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
        'Password confirmation does not match password',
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
      throw new ForbiddenException('Only super admin can create admin user');
    }

    let companyIdToUse: string | null = null;
    const isRequesterGlobal = isGlobalRole(requesterRole);

    if (isRequesterGlobal) {
      if ((GLOBAL_ROLES as readonly string[]).includes(role)) {
        companyIdToUse = null;
      } else {
        if (!bodyCompanyId) {
          throw new BadRequestException(
            'Company ID is required for global roles',
          );
        }
        companyIdToUse = bodyCompanyId;
      }
    } else {
      if (!requesterCompanyId) {
        throw new BadRequestException('Company context is required');
      }
      companyIdToUse = requesterCompanyId;
    }

    if (companyIdToUse) {
      const company = await this.companyRepository.findOne({
        where: { id: companyIdToUse },
      });
      if (!company) {
        throw new NotFoundException('Company not found');
      }
    }

    if (!rest.email) {
      throw new BadRequestException('Email is required');
    }

    const existingEmail = await this.usersRepository.findByEmail(rest.email);
    if (existingEmail) {
      throw new BadRequestException('Email already exists');
    }

    const userData: Partial<User> = {
      ...rest,
      role,
      companyId: companyIdToUse,
      password: await this.passwordHasher.hash(password),
    };

    const newUser = await this.usersRepository
      .createUserWithJobId(userData, (manager, created) =>
        this.outbox.add(manager, userCreatedMessage(created.id)),
      )
      .catch((error: unknown) => {
        // A concurrent request can take the email between the check above and the insert.
        if (this.usersRepository.violatedUniqueProperty(error) === 'email') {
          throw new BadRequestException('Email already exists');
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
      throw new BadRequestException('Role is required');
    }

    if (
      !(await this.authorization.can(
        UserManagementPolicy,
        'grantRole',
        requester,
        updateUserDto.role,
      ))
    ) {
      throw new ForbiddenException(
        'Only super admin can assign the admin role',
      );
    }

    const user = await this.findManageableUser(id, requester);

    user.role = updateUserDto.role;
    const updatedUser = await this.usersRepository.getRepository().save(user);

    this.logger.info('User role updated', { id, role: updateUserDto.role });
    return plainToInstance(UserResponseDto, updatedUser, {
      excludeExtraneousValues: true,
    });
  }

  async deactivateUser(
    id: string,
    requester: UserManagementRequester,
  ): Promise<void> {
    const user = await this.findManageableUser(id, requester);

    user.active = false;
    await this.usersRepository.getRepository().save(user);
    await this.tokenService.revokeAll(user.id);
    this.socketGateway.disconnectUser(user.id);

    this.logger.info('User deactivated', { id });
  }

  async activateUser(
    id: string,
    requester: UserManagementRequester,
  ): Promise<void> {
    const user = await this.findManageableUser(id, requester);

    user.active = true;
    await this.usersRepository.getRepository().save(user);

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
        throw new ForbiddenException('Company context is missing');
      }
      const whereCondition: FindOptionsWhere<User> = {
        id,
        companyId: requesterCompanyId,
      };
      user = await this.usersRepository.findOneByCondition(whereCondition);
    }

    if (!user) {
      throw new NotFoundException('User not found');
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
          ? 'You cannot change your own account from the admin dashboard'
          : 'Only super admin can manage admin accounts',
      );
    }

    return user;
  }
}
