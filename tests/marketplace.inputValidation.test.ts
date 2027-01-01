import { beforeEach, describe, expect, it } from 'vitest';
import { RESERVED_SLUGS } from '../src/constants/slugs';
import Merchant from '../src/models/Merchant';
import MerchantNews from '../src/models/MerchantNews';
import ScreenLayout from '../src/models/ScreenLayout';
import {
  api,
  createMerchantUser,
  layoutPayload,
  MerchantUser,
  saveLayout,
} from './helpers/factories';

describe('RESERVED_SLUGS', () => {
  it('keeps the same list the controllers used before it was shared', () => {
    expect(RESERVED_SLUGS).toEqual([
      'admin',
      'api',
      'assets',
      'static',
      'login',
      'logout',
      'register',
      'screen',
      'builder',
      'dashboard',
      'preview',
      'settings',
      'support',
      'help',
      'favicon.ico',
      'robots.txt',
    ]);
  });

  it.each(['admin', 'dashboard', 'help'])(
    'is used by the screen and merchant slug checks ("%s")',
    async (slug) => {
      const owner = await createMerchantUser();
      const screen = await api()
        .get('/api/marketplace/screens/check-slug')
        .query({ slug })
        .set(owner.auth);
      const merchant = await api()
        .get('/api/marketplace/merchant/check-slug')
        .query({ slug })
        .set(owner.auth);
      const profile = await api().put('/api/marketplace/profile').set(owner.auth).send({ slug });

      expect(screen.body.data).toMatchObject({ available: false });
      expect(merchant.body.data).toMatchObject({ available: false });
      expect(profile.status).toBe(400);
      expect(profile.body.message).toMatch(/reserved/);
    }
  );
});

describe('PUT /api/marketplace/layouts input types', () => {
  let owner: MerchantUser;
  beforeEach(async () => {
    owner = await createMerchantUser({ maxScreens: 2 });
  });

  it('rejects an object layoutId (query operator injection) with 400', async () => {
    await saveLayout(owner, layoutPayload({ name: 'Original' })).expect(200);

    const res = await saveLayout(
      owner,
      layoutPayload({ layoutId: { $ne: null }, name: 'Overwritten', screenSlug: 'other' })
    );

    expect(res.status).toBe(400);
    const layouts = await ScreenLayout.find().lean();
    expect(layouts).toHaveLength(1);
    expect(layouts[0].name).toBe('Original');
  });

  it('rejects a non-string screenSlug with 400 instead of crashing', async () => {
    const res = await saveLayout(owner, layoutPayload({ screenSlug: 123 }));

    expect(res.status).toBe(400);
    expect(await ScreenLayout.countDocuments()).toBe(0);
  });
});

describe('malformed ids in marketplace routes', () => {
  let owner: MerchantUser;
  beforeEach(async () => {
    owner = await createMerchantUser();
  });

  it('DELETE /news/:id returns 404 (not 500) for a malformed id and keeps the news', async () => {
    const created = await api()
      .post('/api/marketplace/news')
      .set(owner.auth)
      .send({ title: 'Gold up', content: 'Up 2%', type: 'Announcements' })
      .expect(200);

    const res = await api().delete('/api/marketplace/news/not-an-object-id').set(owner.auth);

    expect(res.status).toBe(404);
    const doc = await MerchantNews.findOne({ merchantId: owner.merchant!.merchantId }).lean();
    expect(doc!.news.map((n) => n._id!.toString())).toContain(created.body.data._id);
  });

  it('DELETE /news/:id still deletes with a valid id', async () => {
    const created = await api()
      .post('/api/marketplace/news')
      .set(owner.auth)
      .send({ title: 'Gold up', content: 'Up 2%', type: 'Announcements' })
      .expect(200);

    await api()
      .delete(`/api/marketplace/news/${created.body.data._id}`)
      .set(owner.auth)
      .expect(200);

    const doc = await MerchantNews.findOne({ merchantId: owner.merchant!.merchantId }).lean();
    expect(doc!.news).toHaveLength(0);
  });

  it('DELETE /merchant-commodities/:id returns 404 for a malformed id', async () => {
    const res = await api()
      .delete('/api/marketplace/merchant-commodities/not-an-object-id')
      .set(owner.auth);

    expect(res.status).toBe(404);
  });

  it('POST /themes/:themeId/install returns 404 for a malformed id', async () => {
    const res = await api()
      .post('/api/marketplace/themes/not-an-object-id/install')
      .set(owner.auth)
      .send({});

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Theme not found');
  });
});

describe('POST /api/marketplace/merchant/register slug', () => {
  it('never assigns a reserved slug', async () => {
    const user = await createMerchantUser({ withoutMerchant: true });

    const res = await api()
      .post('/api/marketplace/merchant/register')
      .set(user.auth)
      .send({ companyName: 'Admin', email: 'admin-co@example.com', slug: 'admin' });

    expect(res.status).toBe(201);
    expect(res.body.data.slug).toBe('admin-1');
    expect(RESERVED_SLUGS).not.toContain(res.body.data.slug);
  });

  it('suffixes a taken slug', async () => {
    await createMerchantUser({ merchantSlug: 'gold-house' });
    const user = await createMerchantUser({ withoutMerchant: true });

    const res = await api()
      .post('/api/marketplace/merchant/register')
      .set(user.auth)
      .send({ companyName: 'Gold House', email: 'gh@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.data.slug).toBe('gold-house-1');
    expect(await Merchant.countDocuments({ slug: 'gold-house-1' })).toBe(1);
  });
});

describe('validation errors on merchant content', () => {
  let owner: MerchantUser;
  beforeEach(async () => {
    owner = await createMerchantUser();
  });

  it('POST /news returns 400 (not 500) for an invalid news type', async () => {
    const res = await api()
      .post('/api/marketplace/news')
      .set(owner.auth)
      .send({ title: 'Gold up', content: 'Up 2%', type: 'not-a-type' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(await MerchantNews.countDocuments()).toBe(0);
  });

  it('POST /merchant-commodities returns 400 when required fields are missing', async () => {
    const res = await api()
      .post('/api/marketplace/merchant-commodities')
      .set(owner.auth)
      .send({ name: 'Gold bar' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('POST /merchant-commodities still saves a valid commodity', async () => {
    const res = await api().post('/api/marketplace/merchant-commodities').set(owner.auth).send({
      name: 'Gold bar',
      metal: 'gold',
      purity: '999.9',
      weight: 1,
      unit: 'KG',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Gold bar', metal: 'GOLD' });
  });
});
