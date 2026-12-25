import type { UtcDate } from '../utils/utc-date.util.js';

export interface ApiFeaturesOptions {
  page?: number;
  limit?: number;
  sort?: string;
  fields?: string;
  keyword?: string;
  searchFields?: string[];
  from?: UtcDate;
  to?: UtcDate;
  filters?: FilterOperator;
  [key: string]: unknown;
}

export interface FilterOperator {
  [key: string]: {
    [operator: string]: string | number | Date | (string | number)[];
  };
}
