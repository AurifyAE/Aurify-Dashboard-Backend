import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // One in-memory mongod for the whole run; every test file gets its own database.
    globalSetup: ['./tests/setup/globalSetup.ts'],
    // Sets test env vars, connects mongoose and clears collections between tests.
    setupFiles: ['./tests/setup/testSetup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
