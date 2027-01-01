/**
 * Per-test-file harness. Runs before each test file is imported, so the env vars
 * below are in place before any app module (which reads process.env) is loaded.
 *
 * The app never calls dotenv outside src/server.ts, and tests never import server.ts,
 * so the developer's .env (production database) is never read here.
 */
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, inject, vi } from 'vitest';

const mongoUri = inject('mongoUri');

// Hard guard: tests may only ever talk to the local in-memory server.
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(mongoUri)) {
  throw new Error(`Refusing to run tests against a non-local MongoDB: ${mongoUri}`);
}

const dbName = `aurify_test_${randomUUID().replace(/-/g, '')}`;

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `${mongoUri.replace(/\/$/, '')}/${dbName}`;
process.env.JWT_SECRET = 'test-jwt-secret-not-for-production';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.SCREEN_BASE_URL = 'https://screen.test';

// Rate limiters keep in-memory counters per IP for the whole file, and every supertest
// request comes from 127.0.0.1, so they would make tests order-dependent. Replace them
// with pass-throughs here; tests/rateLimiter.test.ts exercises the real limiters.
vi.mock('../../src/middlewares/rateLimiter.middleware', () => {
  const passThrough = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    authLimiter: passThrough,
    registerLimiter: passThrough,
    publicLimiter: passThrough,
    apiLimiter: passThrough,
  };
});

// Keep test output readable: the app logs every request (morgan) and every handled error.
// Run with TEST_LOGS=1 to see them while debugging.
vi.mock('morgan', () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
if (!process.env.TEST_LOGS) {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
}

beforeAll(async () => {
  await mongoose.connect(process.env.MONGO_URI as string, { serverSelectionTimeoutMS: 5000 });
  // Make sure unique indexes exist before tests rely on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});

afterEach(async () => {
  // Fire-and-forget audit/security log writes can land after a response is sent;
  // give them a tick so they don't leak into the next test.
  await new Promise((resolve) => setTimeout(resolve, 10));
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
