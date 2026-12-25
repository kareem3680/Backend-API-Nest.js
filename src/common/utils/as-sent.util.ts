import { Type } from 'class-transformer';

/**
 * Validates the value as it was sent. The global pipe's implicit conversion would first turn
 * a number, an object or a repeated query parameter into text that passes `@IsString()`.
 */
export const AsSent = (): PropertyDecorator => Type(() => Object);
