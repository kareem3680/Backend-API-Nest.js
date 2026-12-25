import { ObjectLiteral, SelectQueryBuilder, Brackets } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import { BadRequestException } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { isISO8601, isUUID } from 'class-validator';
import {
  ApiFeaturesOptions,
  FilterOperator,
} from '../interfaces/api-features-options.interface.js';
import { PaginationResult } from '../interfaces/pagination-result.interface.js';

export class ApiFeatures<T extends ObjectLiteral> {
  private queryBuilder: SelectQueryBuilder<T>;
  private queryString: ApiFeaturesOptions;
  private paginationResult?: PaginationResult;
  private readonly entityAlias: string;
  private readonly excludedFields: string[] = [
    'page',
    'limit',
    'sort',
    'fields',
    'keyword',
    'searchFields',
    'from',
    'to',
    'filters',
  ];
  private static readonly NON_QUERYABLE_FIELDS = new Set([
    'password',
    'changedPasswordAt',
    'sessionVersion',
  ]);
  private static readonly MAX_LIMIT = 100;
  private static readonly MAX_LIST_VALUES = 50;
  private static readonly INT_RANGES: Record<string, [number, number]> = {
    smallint: [-32768, 32767],
    int2: [-32768, 32767],
    int: [-2147483648, 2147483647],
    integer: [-2147483648, 2147483647],
    int4: [-2147483648, 2147483647],
  };
  private readonly validOperators: string[] = [
    'gte',
    'gt',
    'lte',
    'lt',
    'eq',
    'ne',
    'in',
    'nin',
  ];

  constructor(
    queryBuilder: SelectQueryBuilder<T>,
    queryString: ApiFeaturesOptions,
  ) {
    this.queryBuilder = queryBuilder;
    this.queryString = queryString;
    this.entityAlias = this.queryBuilder.alias;
  }

  static fromRequest<T extends ObjectLiteral>(
    queryBuilder: SelectQueryBuilder<T>,
    query: Record<string, unknown>,
    searchFields: string[] = [],
  ): ApiFeatures<T> {
    const page = ApiFeatures.toPositiveInt(query.page) ?? 1;
    const requestedLimit = ApiFeatures.toPositiveInt(query.limit) ?? 10;
    const limit = Math.min(requestedLimit, ApiFeatures.MAX_LIMIT);
    const sort = query.sort as string;
    const fields = query.fields as string;
    const keyword = query.keyword as string;
    // The search columns are fixed by each list; a client cannot choose them.
    if ('searchFields' in query) {
      throw new BadRequestException(
        t('errors.query.invalidField', { args: { field: 'searchFields' } }),
      );
    }
    const from = ApiFeatures.toDate(query.from, 'from');
    const to = ApiFeatures.toDate(query.to, 'to');
    if (from && to && from > to) {
      throw new BadRequestException(t('errors.query.dateRangeOrder'));
    }

    let filters: FilterOperator | undefined;

    Object.keys(query).forEach((key) => {
      const match = key.match(/^filters\[(.+?)\]\[(.+?)\]$/);
      if (match) {
        const [, field, operator] = match;
        if (!filters) filters = {};
        if (!filters[field]) filters[field] = {};
        // Kept as sent, a string or, when repeated, an array: values are typed per column later.
        filters[field][operator] = query[key] as string | string[];
      }
    });

    const dynamicFilters: Record<string, unknown> = {};
    Object.keys(query).forEach((key) => {
      if (
        ![
          'page',
          'limit',
          'sort',
          'fields',
          'keyword',
          'from',
          'to',
          'filters',
        ].includes(key) &&
        !key.startsWith('filters[')
      ) {
        dynamicFilters[key] = query[key];
      }
    });

    return new ApiFeatures<T>(queryBuilder, {
      page,
      limit,
      sort,
      fields,
      keyword,
      searchFields,
      from,
      to,
      filters,
      ...dynamicFilters,
    });
  }

  private static toDate(value: unknown, param: string): Date | undefined {
    if (value === undefined || value === '') {
      return undefined;
    }
    const date =
      typeof value === 'string' && isISO8601(value) && new Date(value);
    if (!date || Number.isNaN(date.getTime())) {
      throw new BadRequestException(
        t('errors.query.invalidDate', { args: { param } }),
      );
    }
    return date;
  }

  private static toPositiveInt(value: unknown): number | undefined {
    if (typeof value !== 'string' && typeof value !== 'number') {
      return undefined;
    }
    const parsed = parseInt(String(value), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  }

  private toSnakeCase(str: string): string {
    if (str.includes('_')) {
      return str;
    }
    return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }

  private resolveColumn(field: string): ColumnMetadata {
    const prefix = `${this.entityAlias}.`;
    const name = field.startsWith(prefix) ? field.slice(prefix.length) : field;
    const column =
      this.queryBuilder.expressionMap.mainAlias?.metadata.columns.find(
        (candidate) =>
          candidate.propertyName === name || candidate.databaseName === name,
      );

    if (
      !column ||
      !column.isSelect ||
      ApiFeatures.NON_QUERYABLE_FIELDS.has(column.propertyName)
    ) {
      throw new BadRequestException(
        t('errors.query.invalidField', { args: { field } }),
      );
    }

    return column;
  }

  private columnPath(field: string): string {
    return `${this.entityAlias}.${this.resolveColumn(field).propertyPath}`;
  }

  // Checks a value against its column type, so a malformed value answers 400 before it reaches
  // the database, where it would fail the query.
  private toColumnValue(
    column: ColumnMetadata,
    value: unknown,
  ): string | number | boolean | Date {
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw this.invalidValue(column);
    }
    const raw = String(value);
    const text = raw.trim();
    const type =
      typeof column.type === 'string'
        ? column.type.toLowerCase()
        : column.type.name.toLowerCase();

    if (column.enum) {
      if (!column.enum.map(String).includes(text)) {
        throw this.invalidValue(column);
      }
      return text;
    }
    if (type === 'uuid') {
      if (!isUUID(text)) {
        throw this.invalidValue(column);
      }
      return text;
    }
    if (type === 'boolean' || type === 'bool') {
      if (text !== 'true' && text !== 'false') {
        throw this.invalidValue(column);
      }
      return text === 'true';
    }
    const intRange = ApiFeatures.INT_RANGES[type];
    if (intRange) {
      const parsed = Number(text);
      if (
        !/^-?\d+$/.test(text) ||
        parsed < intRange[0] ||
        parsed > intRange[1]
      ) {
        throw this.invalidValue(column);
      }
      return parsed;
    }
    if (type === 'bigint' || type === 'int8') {
      if (!/^-?\d{1,18}$/.test(text)) {
        throw this.invalidValue(column);
      }
      return text;
    }
    if (
      [
        'numeric',
        'decimal',
        'real',
        'float',
        'float4',
        'float8',
        'double precision',
        'number',
      ].includes(type)
    ) {
      const parsed = Number(text);
      if (text === '' || !Number.isFinite(parsed)) {
        throw this.invalidValue(column);
      }
      return parsed;
    }
    if (type.startsWith('timestamp') || type === 'date') {
      const parsed = new Date(text);
      if (text === '' || Number.isNaN(parsed.getTime())) {
        throw this.invalidValue(column);
      }
      return parsed;
    }
    return raw;
  }

  private invalidValue(column: ColumnMetadata): BadRequestException {
    return new BadRequestException(
      t('errors.query.invalidValue', { args: { field: column.propertyName } }),
    );
  }

  private toColumnValues(
    column: ColumnMetadata,
    operator: string,
    value: string | number,
  ): (string | number | boolean | Date)[] {
    const items = String(value)
      .split(',')
      .map((item) => item.trim());
    if (items.includes('')) {
      throw new BadRequestException(
        t('errors.query.invalidList', {
          args: { field: column.propertyName, operator },
        }),
      );
    }
    if (items.length > ApiFeatures.MAX_LIST_VALUES) {
      throw new BadRequestException(
        t('errors.query.tooManyValues', {
          args: {
            field: column.propertyName,
            operator,
            max: ApiFeatures.MAX_LIST_VALUES,
          },
        }),
      );
    }
    return items.map((item) => this.toColumnValue(column, item));
  }

  filter(): this {
    if (
      this.queryString.keyword &&
      this.queryString.searchFields &&
      this.queryString.searchFields.length > 0
    ) {
      this.queryBuilder.andWhere(
        new Brackets((qb) => {
          this.queryString.searchFields!.forEach((field, index) => {
            let snakeField = this.toSnakeCase(field);
            if (!snakeField.includes('.')) {
              snakeField = `${this.entityAlias}.${snakeField}`;
            }
            const condition = `LOWER(${snakeField}) LIKE LOWER(:keyword${index})`;
            if (index === 0) {
              qb.where(condition, {
                [`keyword${index}`]: `%${this.queryString.keyword}%`,
              });
            } else {
              qb.orWhere(condition, {
                [`keyword${index}`]: `%${this.queryString.keyword}%`,
              });
            }
          });
        }),
      );
    }
    return this;
  }

  filterByFields(): this {
    const filterFields: Record<string, unknown> = {};

    Object.keys(this.queryString).forEach((key) => {
      if (key.includes('[') || key.includes(']')) {
        return;
      }

      if (
        !this.excludedFields.includes(key) &&
        this.queryString[key] !== undefined
      ) {
        filterFields[key] = this.queryString[key];
      }
    });

    if (this.queryString.filters) {
      Object.entries(this.queryString.filters).forEach(([field, operators]) => {
        Object.entries(operators).forEach(([operator, value]) => {
          if (!this.validOperators.includes(operator)) {
            throw new BadRequestException(
              t('errors.query.invalidOperator', {
                args: { operator, operators: this.validOperators.join(', ') },
              }),
            );
          }
          if (typeof value !== 'string' && typeof value !== 'number') {
            throw new BadRequestException(
              t('errors.query.repeatedOperator', { args: { field, operator } }),
            );
          }
          this.applyOperator(field, operator, value);
        });
      });
    }

    Object.entries(filterFields).forEach(([field, value]) => {
      if (value !== undefined && value !== null) {
        const column = this.resolveColumn(field);
        const paramKey = `filter_${column.propertyName}`;
        this.queryBuilder.andWhere(
          `${this.entityAlias}.${column.propertyPath} = :${paramKey}`,
          { [paramKey]: this.toColumnValue(column, value) },
        );
      }
    });

    return this;
  }

  private applyOperator(
    field: string,
    operator: string,
    value: string | number,
  ): void {
    const column = this.resolveColumn(field);
    const paramKey = `${column.propertyName}_${operator}`;
    const snakeField = `${this.entityAlias}.${column.propertyPath}`;

    if (operator === 'in' || operator === 'nin') {
      const condition = operator === 'in' ? 'IN' : 'NOT IN';
      this.queryBuilder.andWhere(
        `${snakeField} ${condition} (:...${paramKey})`,
        {
          [paramKey]: this.toColumnValues(column, operator, value),
        },
      );
      return;
    }

    const parsedValue = this.toColumnValue(column, value);
    switch (operator) {
      case 'gte':
        this.queryBuilder.andWhere(`${snakeField} >= :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      case 'gt':
        this.queryBuilder.andWhere(`${snakeField} > :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      case 'lte':
        this.queryBuilder.andWhere(`${snakeField} <= :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      case 'lt':
        this.queryBuilder.andWhere(`${snakeField} < :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      case 'eq':
        this.queryBuilder.andWhere(`${snakeField} = :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      case 'ne':
        this.queryBuilder.andWhere(`${snakeField} != :${paramKey}`, {
          [paramKey]: parsedValue,
        });
        break;
      default:
        throw new BadRequestException(
          t('errors.query.invalidOperator', { args: { operator } }),
        );
    }
  }

  dateRange(): this {
    if (this.queryString.from && this.queryString.to) {
      this.queryBuilder.andWhere(
        `${this.entityAlias}.created_at BETWEEN :from AND :to`,
        {
          from: this.queryString.from,
          to: this.queryString.to,
        },
      );
    } else if (this.queryString.from) {
      this.queryBuilder.andWhere(`${this.entityAlias}.created_at >= :from`, {
        from: this.queryString.from,
      });
    } else if (this.queryString.to) {
      this.queryBuilder.andWhere(`${this.entityAlias}.created_at <= :to`, {
        to: this.queryString.to,
      });
    }
    return this;
  }

  sort(defaultSort: string = 'created_at'): this {
    if (this.queryString.sort && this.queryString.sort.trim() !== '') {
      const sortItems = this.queryString.sort
        .split(',')
        .map((field) => {
          const trimmed = field.trim();
          if (!trimmed) return null;
          const isDesc = trimmed.startsWith('-');
          const fieldName = this.columnPath(
            isDesc ? trimmed.substring(1) : trimmed,
          );
          return { fieldName, isDesc };
        })
        .filter(
          (item): item is { fieldName: string; isDesc: boolean } =>
            item !== null,
        );

      if (sortItems.length > 0) {
        const first = sortItems[0];
        this.queryBuilder.orderBy(
          first.fieldName,
          first.isDesc ? 'DESC' : 'ASC',
        );

        for (let i = 1; i < sortItems.length; i++) {
          const item = sortItems[i];
          this.queryBuilder.addOrderBy(
            item.fieldName,
            item.isDesc ? 'DESC' : 'ASC',
          );
        }
      } else {
        this.queryBuilder.orderBy(this.columnPath(defaultSort), 'DESC');
      }
    } else {
      this.queryBuilder.orderBy(this.columnPath(defaultSort), 'DESC');
    }
    return this;
  }

  select(): this {
    if (this.queryString.fields) {
      const fields = this.queryString.fields
        .split(',')
        .map((f) => f.trim())
        .filter((f) => f !== '');

      if (!fields.includes('id')) {
        fields.unshift('id');
      }

      const selectedFields = [
        ...new Set(fields.map((f) => this.columnPath(f))),
      ];
      this.queryBuilder.select(selectedFields);
    }
    return this;
  }

  async paginate(): Promise<this> {
    const page = this.queryString.page || 1;
    const limit = this.queryString.limit || 10;
    const skip = (page - 1) * limit;

    const totalDocs = await this.queryBuilder.getCount();
    const totalPages = Math.ceil(totalDocs / limit);

    this.paginationResult = {
      currentPage: page,
      limit,
      totalDocs,
      totalPages,
      next: page < totalPages ? page + 1 : undefined,
      prev: page > 1 ? page - 1 : undefined,
    };

    this.queryBuilder.skip(skip).take(limit);
    return this;
  }

  build(): this {
    return this.filterByFields().filter().dateRange().sort().select();
  }

  async getManyAndCount(): Promise<[T[], number]> {
    this.build();
    await this.paginate();
    const data = await this.queryBuilder.getMany();
    return [data, this.paginationResult?.totalDocs || 0];
  }

  getQueryBuilder(): SelectQueryBuilder<T> {
    return this.queryBuilder;
  }

  getPaginationResult(): PaginationResult | undefined {
    return this.paginationResult;
  }
}
