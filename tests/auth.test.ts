import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import User from '../src/models/User';
import Merchant from '../src/models/Merchant';
import Session from '../src/models/Session';
import { api, createMerchantUser, STRONG_PASSWORD } from './helpers/factories';

const registerBody = (overrides: Record<string, unknown> = {}) => ({
  companyName: 'Golden Souk Traders',
  email: 'owner@goldensouk.com',
  phone: '+971 50 123 4567',
  password: STRONG_PASSWORD,
  confirmPassword: STRONG_PASSWORD,
  ...overrides,
});

/** Returns the `name=value` pair of a Set-Cookie header, or undefined. */
const getCookie = (res: { headers: Record<string, unknown> }, name: string) => {
  const raw = res.headers['set-cookie'];
  const cookies = (Array.isArray(raw) ? raw : raw ? [raw] : []) as string[];
  return cookies.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`));
};

describe('GET /api/health', () => {
  it('responds 200', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
  });
});

describe('POST /api/auth/register', () => {
  it('creates a user plus a Pending merchant and signs the user in', async () => {
    const res = await api().post('/api/auth/register').send(registerBody());

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.user).toMatchObject({
      email: 'owner@goldensouk.com',
      companyName: 'Golden Souk Traders',
      role: 'user',
      status: 'active',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(typeof res.body.token).toBe('string');

    const token = getCookie(res, 'aurify_token');
    expect(token).toBeDefined();
    expect(token).toMatch(/HttpOnly/i);
    expect(getCookie(res, 'aurify_refresh')).toMatch(/HttpOnly/i);

    const user = await User.findOne({ email: 'owner@goldensouk.com' });
    expect(user).not.toBeNull();
    expect(user!.passwordHash).not.toBe(STRONG_PASSWORD);

    const merchant = await Merchant.findOne({ userId: user!._id.toString() });
    expect(merchant).toMatchObject({
      merchantId: `m_${user!._id.toString()}`,
      slug: 'golden-souk-traders',
      status: 'Pending',
      maxScreens: 1,
    });

    expect(await Session.countDocuments({ userId: user!._id.toString() })).toBe(1);
  });

  it('gives a second company with the same name a suffixed merchant slug', async () => {
    await api().post('/api/auth/register').send(registerBody()).expect(201);
    await api()
      .post('/api/auth/register')
      .send(registerBody({ email: 'other@goldensouk.com' }))
      .expect(201);

    const slugs = (await Merchant.find().sort({ createdAt: 1 })).map((m) => m.slug);
    expect(slugs).toEqual(['golden-souk-traders', 'golden-souk-traders-1']);
  });

  it('never gives a merchant a reserved slug', async () => {
    await api()
      .post('/api/auth/register')
      .send(registerBody({ companyName: 'Admin', email: 'owner@adminco.com' }))
      .expect(201);

    const merchant = await Merchant.findOne();
    expect(merchant!.slug).toBe('admin-1');
  });

  it('rejects a duplicate email with 409 (case-insensitive)', async () => {
    await api().post('/api/auth/register').send(registerBody()).expect(201);
    const res = await api()
      .post('/api/auth/register')
      .send(registerBody({ email: 'OWNER@GoldenSouk.com' }));

    expect(res.status).toBe(409);
    expect(res.body.errors.email).toMatch(/already exists/);
    expect(await User.countDocuments()).toBe(1);
  });

  it.each([
    ['a short password', { password: 'Ab1!', confirmPassword: 'Ab1!' }, 'password'],
    [
      'a password without a symbol',
      { password: 'Abcdefghij1', confirmPassword: 'Abcdefghij1' },
      'password',
    ],
    ['a mismatched confirmation', { confirmPassword: 'Different1!pass' }, 'confirmPassword'],
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['a missing phone', { phone: undefined }, 'phone'],
  ])('rejects %s with 422', async (_label, overrides, field) => {
    const res = await api().post('/api/auth/register').send(registerBody(overrides));

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.errors[field]).toBeDefined();
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a password that contains the email name', async () => {
    const res = await api()
      .post('/api/auth/register')
      .send(
        registerBody({
          email: 'goldtrader@example.com',
          password: 'Goldtrader#2024',
          confirmPassword: 'Goldtrader#2024',
        })
      );

    expect(res.status).toBe(422);
    expect(res.body.errors.password).toMatch(/email/i);
  });

  it('strips unknown fields such as role (no mass assignment)', async () => {
    await api()
      .post('/api/auth/register')
      .send({ ...registerBody(), role: 'super_admin', status: 'active' })
      .expect(201);

    const user = await User.findOne({ email: 'owner@goldensouk.com' });
    expect(user!.role).toBe('user');
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with valid credentials and returns a usable token', async () => {
    const { user } = await createMerchantUser({ email: 'login@example.com' });

    const res = await api()
      .post('/api/auth/login')
      .send({ email: 'LOGIN@example.com', password: STRONG_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(user._id.toString());
    expect(getCookie(res, 'aurify_token')).toBeDefined();
    expect(getCookie(res, 'aurify_refresh')).toBeDefined();

    const me = await api().get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('login@example.com');
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  it('returns the same generic 401 for a wrong password and an unknown email', async () => {
    await createMerchantUser({ email: 'login@example.com' });

    const wrongPassword = await api()
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'Wrong-pass-123' });
    const unknownEmail = await api()
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: STRONG_PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.message).toBe('Invalid email or password');
    expect(unknownEmail.body.message).toBe(wrongPassword.body.message);
  });

  it('rejects a missing password with 422', async () => {
    const res = await api().post('/api/auth/login').send({ email: 'login@example.com' });
    expect(res.status).toBe(422);
    expect(res.body.errors.password).toBeDefined();
  });

  it('locks the account after 5 failed attempts, even for the right password', async () => {
    await createMerchantUser({ email: 'locked@example.com' });

    for (let i = 0; i < 5; i++) {
      await api()
        .post('/api/auth/login')
        .send({ email: 'locked@example.com', password: 'Wrong-pass-123' })
        .expect(401);
    }

    const res = await api()
      .post('/api/auth/login')
      .send({ email: 'locked@example.com', password: STRONG_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/locked/i);
  });

  it('resets the failed-attempt counter after a successful login', async () => {
    const { user } = await createMerchantUser({ email: 'reset@example.com' });
    for (let i = 0; i < 3; i++) {
      await api()
        .post('/api/auth/login')
        .send({ email: 'reset@example.com', password: 'Wrong-pass-123' })
        .expect(401);
    }
    await api()
      .post('/api/auth/login')
      .send({ email: 'reset@example.com', password: STRONG_PASSWORD })
      .expect(200);

    const fresh = await User.findById(user._id);
    expect(fresh!.loginAttempts).toBe(0);
  });

  it('refuses suspended users with 403', async () => {
    await createMerchantUser({ email: 'suspended@example.com', userStatus: 'suspended' });
    const res = await api()
      .post('/api/auth/login')
      .send({ email: 'suspended@example.com', password: STRONG_PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('protected routes', () => {
  it.each([
    ['GET', '/api/auth/me'],
    ['GET', '/api/marketplace/layouts'],
    ['PUT', '/api/marketplace/layouts'],
    ['POST', '/api/marketplace/layouts/layout_x/publish'],
    ['DELETE', '/api/marketplace/layouts/layout_x'],
  ])('%s %s rejects requests without a token', async (method, path) => {
    const res = await api()[method.toLowerCase() as 'get' | 'put' | 'post' | 'delete'](path);
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no token/i);
  });

  it('rejects a token signed with a different secret', async () => {
    const { userId } = await createMerchantUser();
    const forged = jwt.sign({ id: userId, email: 'x@example.com', role: 'user' }, 'wrong-secret');
    const res = await api().get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const { userId } = await createMerchantUser();
    const expired = jwt.sign(
      { id: userId, email: 'x@example.com', role: 'user' },
      process.env.JWT_SECRET as string,
      { expiresIn: -10 }
    );
    const res = await api().get('/api/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('rejects a valid token whose user was deleted', async () => {
    const { user, auth } = await createMerchantUser();
    await User.deleteOne({ _id: user._id });
    const res = await api().get('/api/auth/me').set(auth);
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/no longer exists/i);
  });

  it('rejects a valid token whose user was suspended afterwards', async () => {
    const { user, auth } = await createMerchantUser();
    await User.updateOne({ _id: user._id }, { status: 'suspended' });
    const res = await api().get('/api/auth/me').set(auth);
    expect(res.status).toBe(403);
  });

  it('accepts the token from the aurify_token cookie', async () => {
    const { token } = await createMerchantUser({ email: 'cookie@example.com' });
    const res = await api().get('/api/auth/me').set('Cookie', `aurify_token=${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('cookie@example.com');
  });
});

describe('refresh and logout', () => {
  const loginAgent = async () => {
    await createMerchantUser({ email: 'session@example.com' });
    const agent = api();
    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'session@example.com', password: STRONG_PASSWORD })
      .expect(200);
    const refresh = getCookie(login, 'aurify_refresh')!.split(';')[0];
    return { token: login.body.token as string, refresh };
  };

  it('issues a new access token from the refresh cookie', async () => {
    const { refresh } = await loginAgent();
    const res = await api().post('/api/auth/refresh').set('Cookie', refresh);
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
  });

  it('rejects refresh without a cookie or with an unknown token', async () => {
    expect((await api().post('/api/auth/refresh')).status).toBe(401);
    const res = await api().post('/api/auth/refresh').set('Cookie', 'aurify_refresh=bogus');
    expect(res.status).toBe(401);
  });

  it('logout revokes the refresh session', async () => {
    const { token, refresh } = await loginAgent();
    await api()
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', refresh)
      .expect(200);

    const res = await api().post('/api/auth/refresh').set('Cookie', refresh);
    expect(res.status).toBe(401);
  });
});
