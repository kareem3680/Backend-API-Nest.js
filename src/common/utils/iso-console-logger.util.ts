import { ConsoleLogger } from '@nestjs/common';

/** Nest's console logger with ISO 8601 UTC times, like LoggerService. */
export class IsoConsoleLogger extends ConsoleLogger {
  protected override getTimestamp(): string {
    return new Date().toISOString();
  }

  protected override getJsonLogObject(
    ...args: Parameters<ConsoleLogger['getJsonLogObject']>
  ): ReturnType<ConsoleLogger['getJsonLogObject']> {
    const entry = super.getJsonLogObject(...args);
    // Nest types the field as epoch milliseconds; it is only ever serialized.
    return {
      ...entry,
      timestamp: new Date(entry.timestamp).toISOString() as unknown as number,
    };
  }
}
