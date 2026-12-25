import {
  Repository,
  ObjectLiteral,
  FindOptionsWhere,
  SelectQueryBuilder,
} from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { ApiFeatures } from '../../common/utils/api-features.util.js';
import {
  PaginatedResponseDto,
  PaginationMetaDto,
} from '../../common/dto/paginated-response.dto.js';
import { ClassConstructor } from '../../common/interfaces/class-constructor.interface.js';
import { violatedUniqueProperty } from '../../common/utils/unique-violation.util.js';

export abstract class BaseRepository<T extends ObjectLiteral> {
  constructor(protected readonly repository: Repository<T>) {}

  async create(data: Partial<T>): Promise<T> {
    const entity = this.repository.create(data as T);
    return this.repository.save(entity);
  }

  async findOne(id: string): Promise<T | null> {
    const whereClause = { id } as unknown as FindOptionsWhere<T>;
    return this.repository.findOne({ where: whereClause });
  }

  async findOneByCondition(condition: FindOptionsWhere<T>): Promise<T | null> {
    return this.repository.findOne({ where: condition });
  }

  async update(id: string, data: Partial<T>): Promise<T | null> {
    await this.repository.update(id, data);
    return this.findOne(id);
  }

  violatedUniqueProperty(error: unknown): string | undefined {
    return violatedUniqueProperty(error, this.repository.metadata);
  }

  createQueryBuilder(alias: string): SelectQueryBuilder<T> {
    return this.repository.createQueryBuilder(alias);
  }

  async paginateWithFiltersAndDto<DTO>(
    queryBuilder: SelectQueryBuilder<T>,
    query: Record<string, unknown>,
    dtoClass: ClassConstructor<DTO>,
    searchFields: string[] = [],
  ): Promise<PaginatedResponseDto<DTO>> {
    const apiFeatures = ApiFeatures.fromRequest<T>(
      queryBuilder,
      query,
      searchFields,
    );

    const [data, total] = await apiFeatures.getManyAndCount();
    const paginationResult = apiFeatures.getPaginationResult();

    const paginationMeta = new PaginationMetaDto();
    paginationMeta.currentPage = paginationResult?.currentPage ?? 1;
    paginationMeta.limit = paginationResult?.limit ?? 10;
    paginationMeta.totalDocs = total;
    paginationMeta.totalPages = paginationResult?.totalPages ?? 1;
    paginationMeta.next = paginationResult?.next;
    paginationMeta.prev = paginationResult?.prev;

    const response = new PaginatedResponseDto<DTO>();
    response.data = plainToInstance(dtoClass, data, {
      excludeExtraneousValues: true,
    });
    response.results = data.length;
    response.pagination = paginationMeta;

    return response;
  }

  getRepository(): Repository<T> {
    return this.repository;
  }
}
