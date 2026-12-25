import { ObjectLiteral, SelectQueryBuilder, Brackets } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import { BadRequestException } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { isUUID } from 'class-validator';
import {
  ApiFeaturesOptions,
  FilterOperator,
} from '../interfaces/api-features-options.interface.js';
import { MAX_PAGE, toDigitsNumber } from '../dto/pagination.dto.js';
import { PaginationResult } from '../interfaces/pagination-result.interface.js';
import { parseUtcDate, type UtcDate } from './utc-date.util.js';

/** A date without a time stands for its whole UTC day. */
type ColumnValue = string | number | boolean | Date | Required<UtcDate>;

const isDay = (value: ColumnValue): value is Required<UtcDate> =>
  typeof value === 'object' && 'nextDay' in value;

const COMPARISONS: Record<string, string> = {
  gte: '>=',
  gt: '>',
  lte: '<=',
  lt: '<',
  eq: '=',
  ne: '!=',
};

const FILTER_KEY = /^filters\[([^[\]]+)\]\[([^[\]]+)\]$/;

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
    const page = ApiFeatures.toPositiveInt(query.page, 'page', MAX_PAGE) ?? 1;
    const limit =
      ApiFeatures.toPositiveInt(query.limit, 'limit', ApiFeatures.MAX_LIMIT) ??
      10;
    const sort = ApiFeatures.toText(query.sort, 'sort');
    const fields = ApiFeatures.toText(query.fields, 'fields');
    const keyword = ApiFeatures.toText(query.keyword, 'keyword');
    // The search columns are fixed by each list, and `filters` needs a field and an operator.
    for (const field of ['searchFields', 'filters']) {
      if (field in query) {
        throw new BadRequestException(
          t('errors.query.invalidField', { args: { field } }),
        );
      }
    }
    const from = ApiFeatures.toDate(query.from, 'from');
    const to = ApiFeatures.toDate(query.to, 'to');
    if (
      from &&
      to &&
      from.start >= (to.nextDay ?? new Date(to.start.getTime() + 1))
    ) {
      throw new BadRequestException(t('errors.query.dateRangeOrder'));
    }

    let filters: FilterOperator | undefined;

    Object.keys(query).forEach((key) => {
      const match = FILTER_KEY.exec(key);
      if (match) {
        const [, field, operator] = match;
        // No prototype: a field named __proto__ would otherwise write to every object.
        filters ??= Object.create(null) as FilterOperator;
        filters[field] ??= Object.create(null) as FilterOperator[string];
        // Kept as sent, a string or, when repeated, an array: values are typed per column later.
        filters[field][operator] = query[key] as string | string[];
      }
    });

    const dynamicFilters = Object.create(null) as Record<string, unknown>;
    Object.keys(query).forEach((key) => {
      if (
        !['page', 'limit', 'sort', 'fields', 'keyword', 'from', 'to'].includes(
          key,
        ) &&
        !FILTER_KEY.test(key)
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

  private static toDate(value: unknown, param: string): UtcDate | undefined {
    if (value === undefined) {
      return undefined;
    }
    const date = typeof value === 'string' ? parseUtcDate(value) : null;
    if (!date) {
      throw new BadRequestException(
        t('errors.query.invalidDate', { args: { param } }),
      );
    }
    return date;
  }

  // A repeated parameter arrives as an array.
  private static toText(value: unknown, param: string): string | undefined {
    if (value === undefined || typeof value === 'string') {
      return value;
    }
    throw new BadRequestException(
      t('errors.query.invalidValue', { args: { field: param } }),
    );
  }

  private static toPositiveInt(
    value: unknown,
    param: string,
    max: number,
  ): number | undefined {
    if (value === undefined) {
      return undefined;
    }
    const parsed = toDigitsNumber(value);
    if (!(parsed >= 1 && parsed <= max)) {
      throw new BadRequestException(
        t('errors.query.invalidValue', { args: { field: param } }),
      );
    }
    return parsed;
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
  private toColumnValue(column: ColumnMetadata, value: unknown): ColumnValue {
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw this.invalidValue(column);
    }
    const raw = String(value);
    const text = raw.trim();
    const type =
      typeof column.type === 'string'
        ? column.type.toLowerCase()
        : column.type.name.toLowerCase();

    if (text === '') {
      throw this.invalidValue(column);
    }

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
      if (!Number.isFinite(parsed)) {
        throw this.invalidValue(column);
      }
      return parsed;
    }
    if (type.startsWith('timestamp') || type === 'date') {
      const parsed = parseUtcDate(text);
      if (!parsed) {
        throw this.invalidValue(column);
      }
      return parsed.nextDay
        ? { ...parsed, nextDay: parsed.nextDay }
        : parsed.start;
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
  ): ColumnValue[] {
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
      // %, _ and \ stand for themselves, not for LIKE wildcards.
      const keyword = `%${this.queryString.keyword.replace(/[\\%_]/g, '\\$&')}%`;
      this.queryBuilder.andWhere(
        new Brackets((qb) => {
          this.queryString.searchFields!.forEach((field, index) => {
            let snakeField = this.toSnakeCase(field);
            if (!snakeField.includes('.')) {
              snakeField = `${this.entityAlias}.${snakeField}`;
            }
            const condition = `LOWER(${snakeField}) LIKE LOWER(:keyword${index})`;
            if (index === 0) {
              qb.where(condition, { [`keyword${index}`]: keyword });
            } else {
              qb.orWhere(condition, { [`keyword${index}`]: keyword });
            }
          });
        }),
      );
    }
    return this;
  }

  filterByFields(): this {
    const filterFields = Object.create(null) as Record<string, unknown>;

    Object.keys(this.queryString).forEach((key) => {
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
        this.compare(
          `${this.entityAlias}.${column.propertyPath}`,
          'eq',
          this.toColumnValue(column, value),
          paramKey,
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
      const values = this.toColumnValues(column, operator, value);
      if (values.some(isDay)) {
        this.whereInDays(snakeField, operator, values, paramKey);
        return;
      }
      const condition = operator === 'in' ? 'IN' : 'NOT IN';
      this.queryBuilder.andWhere(
        `${snakeField} ${condition} (:...${paramKey})`,
        { [paramKey]: values },
      );
      return;
    }

    this.compare(
      snakeField,
      operator,
      this.toColumnValue(column, value),
      paramKey,
    );
  }

  private compare(
    column: string,
    operator: string,
    value: ColumnValue,
    paramKey: string,
  ): void {
    if (!isDay(value)) {
      this.queryBuilder.andWhere(
        `${column} ${COMPARISONS[operator]} :${paramKey}`,
        { [paramKey]: value },
      );
      return;
    }

    if (operator === 'eq' || operator === 'ne') {
      this.whereInDays(
        column,
        operator === 'eq' ? 'in' : 'nin',
        [value],
        paramKey,
      );
      return;
    }
    // After a day, or up to and including it, is measured from the start of the next one.
    const [comparison, bound] = {
      gte: ['>=', value.start],
      gt: ['>=', value.nextDay],
      lte: ['<', value.nextDay],
      lt: ['<', value.start],
    }[operator] as [string, Date];
    this.queryBuilder.andWhere(`${column} ${comparison} :${paramKey}`, {
      [paramKey]: bound,
    });
  }

  private whereInDays(
    column: string,
    operator: 'in' | 'nin',
    values: ColumnValue[],
    paramKey: string,
  ): void {
    const parameters: Record<string, unknown> = {};
    const matches = values.map((value, index) => {
      const key = `${paramKey}_${index}`;
      if (!isDay(value)) {
        parameters[key] = value;
        return `${column} = :${key}`;
      }
      parameters[key] = value.start;
      parameters[`${key}_end`] = value.nextDay;
      return `(${column} >= :${key} AND ${column} < :${key}_end)`;
    });
    this.queryBuilder.andWhere(
      `${operator === 'nin' ? 'NOT ' : ''}(${matches.join(' OR ')})`,
      parameters,
    );
  }

  dateRange(): this {
    const createdAt = `${this.entityAlias}.created_at`;
    const { from, to } = this.queryString;
    if (from) {
      this.queryBuilder.andWhere(`${createdAt} >= :from`, {
        from: from.start,
      });
    }
    if (to) {
      this.queryBuilder.andWhere(
        `${createdAt} ${to.nextDay ? '<' : '<='} :to`,
        { to: to.nextDay ?? to.start },
      );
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
    // Rows with equal sort values need one fixed order, or a page could repeat or skip them.
    const id = this.columnPath('id');
    if (!(id in this.queryBuilder.expressionMap.orderBys)) {
      this.queryBuilder.addOrderBy(id, 'ASC');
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

  getPaginationResult(): PaginationResult | undefined {
    return this.paginationResult;
  }
}
