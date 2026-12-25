import { defineConfig } from 'vitest/config';

// UTC like every process of the app; TEST_TZ shows that a run in another zone gives the same results.
process.env.TZ = process.env.TEST_TZ ?? 'UTC';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
  },
});
