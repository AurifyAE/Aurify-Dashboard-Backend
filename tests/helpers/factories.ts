import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import User, { UserRole, UserStatus } from '../../src/models/User';
import Merchant, { MerchantStatus } from '../../src/models/Merchant';
import { issueAccessToken } from '../../src/services/token.service';

export const api = () => request(app);

/** Meets the app's password policy (10+ chars, upper, lower, number, symbol). */
export const STRONG_PASSWORD = 'Tr0ub4dor&Horse';

let seq = 0;
const nextId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

export interface MerchantUserOptions {
  email?: string;
  password?: string;
  companyName?: string;
  role?: UserRole;
  userStatus?: UserStatus;
  merchantStatus?: MerchantStatus;
  merchantSlug?: string;
  maxScreens?: number;
  /** Skip creating the Merchant document (e.g. for admin accounts). */
  withoutMerchant?: boolean;
}

/**
 * Creates a User (and by default its Merchant, like /auth/register does) directly in the
 * database and signs an access token with the test JWT secret. Faster than going through
 * /auth/register and independent of the register flow under test.
 */
export const createMerchantUser = async (opts: MerchantUserOptions = {}) => {
  const id = nextId();
  const email = opts.email ?? `merchant-${id}@example.com`;
  const companyName = opts.companyName ?? `Company ${id}`;
  const user = await User.create({
    companyName,
    email,
    phone: '+971500000000',
    // Low cost factor keeps tests fast; bcrypt.compare works with any cost.
    passwordHash: await bcrypt.hash(opts.password ?? STRONG_PASSWORD, 4),
    role: opts.role ?? 'user',
    status: opts.userStatus ?? 'active',
  });
  const userId = user._id.toString();

  const merchant = opts.withoutMerchant
    ? null
    : await Merchant.create({
        merchantId: `m_${userId}`,
        userId,
        companyName,
        slug: opts.merchantSlug ?? `merchant-${id}`,
        email,
        status: opts.merchantStatus ?? 'Active',
        maxScreens: opts.maxScreens ?? 1,
      });

  const token = issueAccessToken({ id: userId, email, role: user.role, companyName });
  const auth = { Authorization: `Bearer ${token}` };

  return { user, userId, merchant, token, auth };
};

export type MerchantUser = Awaited<ReturnType<typeof createMerchantUser>>;

/** A layout body that passes publish validation (it has a themeId). */
export const layoutPayload = (overrides: Record<string, unknown> = {}) => ({
  name: 'Lobby Screen',
  screenSlug: 'lobby',
  themeId: 'theme-royal',
  header: { layout: 'classic', title: 'Original title' },
  body: { rows: 3 },
  widgets: ['Spot Rates', 'Clock'],
  ...overrides,
});

export const saveLayout = (owner: MerchantUser, body: Record<string, unknown>) =>
  api().put('/api/marketplace/layouts').set(owner.auth).send(body);

export const publishLayout = (owner: MerchantUser, layoutId: string) =>
  api().post(`/api/marketplace/layouts/${layoutId}/publish`).set(owner.auth).send({});

export const getLive = (merchantSlug: string, screenSlug?: string) =>
  api().get(`/api/marketplace/live/${merchantSlug}${screenSlug ? `/${screenSlug}` : ''}`);
