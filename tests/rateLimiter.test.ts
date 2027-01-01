import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// testSetup.ts replaces the limiters with pass-throughs for the other suites; load the
// real ones here and mount them on a throwaway app so the counters start from zero.
type Limiters = typeof import('../src/middlewares/rateLimiter.middleware');

let limiters: Limiters;
beforeAll(async () => {
  limiters = await vi.importActual<Limiters>('../src/middlewares/rateLimiter.middleware');
});

const appWith = (limiter: express.RequestHandler) => {
  const app = express();
  app.post('/limited', limiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
};

describe('authLimiter (login)', () => {
  it('allows 10 attempts per client per window, then answers 429', async () => {
    const app = appWith(limiters.authLimiter);
    for (let i = 0; i < 10; i++) {
      await request(app).post('/limited').set('X-Forwarded-For', '203.0.113.7').expect(200);
    }

    const res = await request(app).post('/limited').set('X-Forwarded-For', '203.0.113.7');
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/Too many authentication attempts/);

    // A different client is unaffected.
    await request(app).post('/limited').set('X-Forwarded-For', '203.0.113.8').expect(200);
  });
});

describe('registerLimiter', () => {
  it('allows 5 registrations per IP per hour, then answers 429', async () => {
    const app = appWith(limiters.registerLimiter);
    for (let i = 0; i < 5; i++) {
      await request(app).post('/limited').expect(200);
    }

    const res = await request(app).post('/limited');
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/Too many registration requests/);
  });
});
