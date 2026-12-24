import { EntityMetadata, QueryFailedError } from 'typeorm';

const UNIQUE_VIOLATION = '23505';

/** The property of `metadata` whose unique constraint or unique index the error violated. */
export function violatedUniqueProperty(
  error: unknown,
  metadata: EntityMetadata,
): string | undefined {
  if (!(error instanceof QueryFailedError)) {
    return undefined;
  }
  const { code, constraint } = error.driverError as {
    code?: string;
    constraint?: string;
  };
  if (code !== UNIQUE_VIOLATION || !constraint) {
    return undefined;
  }

  // An index on lower(column), which TypeORM cannot declare, is named <table>_<column>_lower_idx.
  const lowered = metadata.columns.find(
    (column) =>
      constraint === `${metadata.tableName}_${column.databaseName}_lower_idx`,
  );
  if (lowered) {
    return lowered.propertyName;
  }

  const match = [
    ...metadata.uniques,
    ...metadata.indices.filter((index) => index.isUnique),
  ].find((unique) => unique.name === constraint);
  return match?.columns.length === 1
    ? match.columns[0].propertyName
    : undefined;
}
