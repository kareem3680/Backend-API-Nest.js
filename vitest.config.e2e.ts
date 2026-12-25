import { defineConfig } from 'vitest/config';

// UTC like every process of the app; TEST_TZ shows that a run in another zone gives the same results.
process.env.TZ = process.env.TEST_TZ ?? 'UTC';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    setupFiles: ['./test/setup-e2e.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
