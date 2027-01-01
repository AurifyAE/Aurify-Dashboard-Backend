import { beforeEach, describe, expect, it } from 'vitest';
import Merchant from '../src/models/Merchant';
import ScreenLayout from '../src/models/ScreenLayout';
import { PublishedLayoutVersion, ScreenRecord } from '../src/models/PublishedScreen';
import {
  api,
  createMerchantUser,
  getLive,
  layoutPayload,
  MerchantUser,
  publishLayout,
  saveLayout,
} from './helpers/factories';

const RESERVED = ['admin', 'api', 'login', 'dashboard', 'preview', 'screen', 'settings'];

describe('PUT /api/marketplace/layouts (save)', () => {
  let owner: MerchantUser;
  beforeEach(async () => {
    owner = await createMerchantUser({ merchantSlug: 'gold-house', maxScreens: 2 });
  });

  it('creates a new draft layout with a generated layoutId', async () => {
    const res = await saveLayout(owner, layoutPayload());

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      merchantId: owner.merchant!.merchantId,
      name: 'Lobby Screen',
      screenSlug: 'lobby',
      themeId: 'theme-royal',
      status: 'draft',
      hasUnpublishedChanges: false,
      widgets: ['Spot Rates', 'Clock'],
    });
    expect(res.body.data.layoutId).toMatch(/^layout_[a-f0-9]{24}$/);
    expect(await ScreenLayout.countDocuments()).toBe(1);
  });

  it('defaults the name to "Main Screen" and the slug to "main"', async () => {
    const res = await saveLayout(owner, {});
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Main Screen');
    expect(res.body.data.screenSlug).toBe('main');
  });

  it('slugifies the screen slug', async () => {
    const res = await saveLayout(owner, layoutPayload({ screenSlug: '  Front Window #1! ' }));
    expect(res.status).toBe(200);
    expect(res.body.data.screenSlug).toBe('front-window-1');
  });

  it('updates an existing layout in place when layoutId is sent', async () => {
    const created = await saveLayout(owner, layoutPayload());
    const { layoutId } = created.body.data;

    const res = await saveLayout(owner, layoutPayload({ layoutId, name: 'Renamed' }));

    expect(res.status).toBe(200);
    expect(res.body.data.layoutId).toBe(layoutId);
    expect(res.body.data.name).toBe('Renamed');
    expect(await ScreenLayout.countDocuments()).toBe(1);
  });

  it('lists the merchant layouts with the merchant slug attached', async () => {
    await saveLayout(owner, layoutPayload());
    const res = await api().get('/api/marketplace/layouts').set(owner.auth);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ screenSlug: 'lobby', merchantSlug: 'gold-house' });
  });

  it('fails with 500 when the user has no merchant profile', async () => {
    const orphan = await createMerchantUser({ withoutMerchant: true });
    const res = await saveLayout(orphan, layoutPayload());
    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/Merchant profile not found/);
  });

  describe('screen limit', () => {
    it('blocks new layouts once maxScreens is reached', async () => {
      await saveLayout(owner, layoutPayload({ screenSlug: 'one' })).expect(200);
      await saveLayout(owner, layoutPayload({ screenSlug: 'two' })).expect(200);

      const res = await saveLayout(owner, layoutPayload({ screenSlug: 'three' }));

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/Screen limit reached.*up to 2 screen/);
      expect(await ScreenLayout.countDocuments()).toBe(2);
    });

    it('still allows editing existing layouts at the limit', async () => {
      const single = await createMerchantUser({ maxScreens: 1 });
      const created = await saveLayout(single, layoutPayload());
      const res = await saveLayout(
        single,
        layoutPayload({ layoutId: created.body.data.layoutId, name: 'Edited' })
      );
      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Edited');
    });

    it('frees a slot when a layout is deleted', async () => {
      const single = await createMerchantUser({ maxScreens: 1 });
      const created = await saveLayout(single, layoutPayload());
      await saveLayout(single, layoutPayload({ screenSlug: 'second' })).expect(403);

      await api()
        .delete(`/api/marketplace/layouts/${created.body.data.layoutId}`)
        .set(single.auth)
        .expect(200);

      await saveLayout(single, layoutPayload({ screenSlug: 'second' })).expect(200);
    });

    // Regression: the limit used to be checked only when the request had no layoutId, so a
    // client could mint layouts past its plan by sending any unused layoutId.
    it('blocks new layouts past the limit even when the client supplies a layoutId', async () => {
      const single = await createMerchantUser({ maxScreens: 1 });
      await saveLayout(single, layoutPayload({ screenSlug: 'one' })).expect(200);

      const res = await saveLayout(
        single,
        layoutPayload({ layoutId: 'layout_client_made_up', screenSlug: 'two' })
      );

      expect(res.status).toBe(403);
      expect(await ScreenLayout.countDocuments({ merchantId: single.merchant!.merchantId })).toBe(
        1
      );
    });
  });

  describe('slug validation', () => {
    it.each(RESERVED)('rejects the reserved slug "%s" with 400', async (slug) => {
      const res = await saveLayout(owner, layoutPayload({ screenSlug: slug }));
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/reserved/);
      expect(await ScreenLayout.countDocuments()).toBe(0);
    });

    it('rejects reserved slugs after slugifying (e.g. "Admin ")', async () => {
      const res = await saveLayout(owner, layoutPayload({ screenSlug: 'Admin ' }));
      expect(res.status).toBe(400);
    });

    it('rejects a slug already used by another of the merchant layouts with 409', async () => {
      await saveLayout(owner, layoutPayload({ screenSlug: 'lobby' })).expect(200);
      const res = await saveLayout(owner, layoutPayload({ screenSlug: 'lobby', name: 'Dup' }));

      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already taken/);
      expect(await ScreenLayout.countDocuments()).toBe(1);
    });

    it('rejects renaming a layout onto a sibling slug', async () => {
      await saveLayout(owner, layoutPayload({ screenSlug: 'lobby' })).expect(200);
      const second = await saveLayout(owner, layoutPayload({ screenSlug: 'window' }));

      const res = await saveLayout(
        owner,
        layoutPayload({ layoutId: second.body.data.layoutId, screenSlug: 'lobby' })
      );
      expect(res.status).toBe(409);
    });

    it('lets a layout keep its own slug when re-saved', async () => {
      const created = await saveLayout(owner, layoutPayload({ screenSlug: 'lobby' }));
      await saveLayout(
        owner,
        layoutPayload({ layoutId: created.body.data.layoutId, screenSlug: 'lobby' })
      ).expect(200);
    });

    it('allows two different merchants to use the same slug', async () => {
      const other = await createMerchantUser();
      await saveLayout(owner, layoutPayload({ screenSlug: 'lobby' })).expect(200);
      await saveLayout(other, layoutPayload({ screenSlug: 'lobby' })).expect(200);
    });
  });

  describe('GET /screens/check-slug', () => {
    const check = (slug: string, excludeLayoutId?: string) =>
      api()
        .get('/api/marketplace/screens/check-slug')
        .query({ slug, ...(excludeLayoutId ? { excludeLayoutId } : {}) })
        .set(owner.auth);

    it('reports availability', async () => {
      const res = await check('lobby');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ available: true });
    });

    it.each([
      ['', /required/],
      ['has space', /Only lowercase/],
      ['under_score', /Only lowercase/],
      ['admin', /reserved/],
    ])('reports "%s" as unavailable', async (slug, message) => {
      const res = await check(slug);
      expect(res.body.data.available).toBe(false);
      expect(res.body.data.message).toMatch(message);
    });

    it('reports a used slug as taken unless it belongs to the excluded layout', async () => {
      const created = await saveLayout(owner, layoutPayload({ screenSlug: 'lobby' }));
      expect((await check('lobby')).body.data.available).toBe(false);
      expect((await check('lobby', created.body.data.layoutId)).body.data.available).toBe(true);
    });
  });
});

describe('publishing and the live endpoint', () => {
  let owner: MerchantUser;
  beforeEach(async () => {
    owner = await createMerchantUser({ merchantSlug: 'gold-house', maxScreens: 3 });
  });

  const createLayout = async (overrides: Record<string, unknown> = {}) => {
    const res = await saveLayout(owner, layoutPayload(overrides)).expect(200);
    return res.body.data as { layoutId: string; screenSlug: string };
  };

  it.each(['Pending', 'Suspended'] as const)(
    'refuses to publish while the merchant is %s',
    async (status) => {
      const { layoutId } = await createLayout();
      await Merchant.updateOne({ merchantId: owner.merchant!.merchantId }, { status });

      const res = await publishLayout(owner, layoutId);

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/must be Active/);
      expect(await PublishedLayoutVersion.countDocuments()).toBe(0);
      expect(await ScreenRecord.countDocuments()).toBe(0);
    }
  );

  it('returns 404 for an unknown layout', async () => {
    const res = await publishLayout(owner, 'layout_does_not_exist');
    expect(res.status).toBe(404);
  });

  it('refuses to publish a layout with neither a theme nor a header layout', async () => {
    const { layoutId } = await createLayout({ themeId: undefined, header: { title: 'x' } });
    const res = await publishLayout(owner, layoutId);
    expect(res.status).toBe(400);
  });

  it('publishes with only a header layout (no theme)', async () => {
    const { layoutId } = await createLayout({ themeId: undefined, header: { layout: 'split' } });
    await publishLayout(owner, layoutId).expect(200);
  });

  it('publishes a snapshot, marks the layout published and puts the screen live', async () => {
    const { layoutId } = await createLayout();

    const res = await publishLayout(owner, layoutId);

    expect(res.status).toBe(200);
    expect(res.body.data.liveUrl).toBe('https://screen.test/gold-house/lobby');
    expect(res.body.data.published).toMatchObject({ layoutId, version: 1, status: 'published' });
    expect(res.body.data.screen).toMatchObject({ layoutId, screenSlug: 'lobby', live: true });

    const layout = await ScreenLayout.findOne({ layoutId }).lean();
    expect(layout).toMatchObject({ status: 'published', hasUnpublishedChanges: false });

    const live = await getLive('gold-house', 'lobby');
    expect(live.status).toBe(200);
    expect(live.body.data.layout).toMatchObject({
      layoutId,
      name: 'Lobby Screen',
      header: { layout: 'classic', title: 'Original title' },
    });
    expect(live.body.data.merchant.slug).toBe('gold-house');
    expect(live.body.data.screen.live).toBe(true);
  });

  it('serves the "main" screen when no screen slug is given', async () => {
    await createLayout({ screenSlug: 'main' }).then(({ layoutId }) =>
      publishLayout(owner, layoutId).expect(200)
    );
    const live = await getLive('gold-house');
    expect(live.status).toBe(200);
    expect(live.body.data.layout.screenSlug).toBe('main');
  });

  it('returns 404 from the live endpoint for unknown merchants, screens and drafts', async () => {
    await createLayout({ screenSlug: 'draft-only' });
    expect((await getLive('no-such-merchant', 'lobby')).status).toBe(404);
    expect((await getLive('gold-house', 'lobby')).status).toBe(404);
    expect((await getLive('gold-house', 'draft-only')).status).toBe(404);
  });

  it('takes the live screen down when the merchant is no longer Active', async () => {
    const { layoutId } = await createLayout();
    await publishLayout(owner, layoutId).expect(200);
    await Merchant.updateOne({ merchantId: owner.merchant!.merchantId }, { status: 'Suspended' });

    const live = await getLive('gold-house', 'lobby');
    expect(live.status).toBe(404);
  });

  describe('editing a published layout', () => {
    let layoutId: string;
    beforeEach(async () => {
      ({ layoutId } = await createLayout());
      await publishLayout(owner, layoutId).expect(200);
    });

    it('keeps it published and flags unpublished changes', async () => {
      const res = await saveLayout(
        owner,
        layoutPayload({ layoutId, header: { layout: 'classic', title: 'Draft title' } })
      );

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'published', hasUnpublishedChanges: true });
    });

    it('keeps serving the published snapshot, not the later draft edits', async () => {
      await saveLayout(
        owner,
        layoutPayload({
          layoutId,
          name: 'Draft name',
          header: { layout: 'classic', title: 'Draft title' },
        })
      ).expect(200);

      const live = await getLive('gold-house', 'lobby');
      expect(live.status).toBe(200);
      expect(live.body.data.layout.name).toBe('Lobby Screen');
      expect(live.body.data.layout.header.title).toBe('Original title');
    });

    it('serves the edits and clears the flag after republishing', async () => {
      await saveLayout(
        owner,
        layoutPayload({ layoutId, header: { layout: 'classic', title: 'Second title' } })
      ).expect(200);

      const res = await publishLayout(owner, layoutId);
      expect(res.status).toBe(200);
      expect(res.body.data.published.version).toBe(2);

      const layout = await ScreenLayout.findOne({ layoutId }).lean();
      expect(layout).toMatchObject({ status: 'published', hasUnpublishedChanges: false });

      const live = await getLive('gold-house', 'lobby');
      expect(live.body.data.layout.header.title).toBe('Second title');
      expect(await PublishedLayoutVersion.countDocuments({ layoutId })).toBe(2);
    });

    it('keeps the old URL on air until the slug change is republished', async () => {
      await saveLayout(owner, layoutPayload({ layoutId, screenSlug: 'front' })).expect(200);

      // Not republished yet: the old URL still serves the last snapshot.
      expect((await getLive('gold-house', 'lobby')).status).toBe(200);
      expect((await getLive('gold-house', 'front')).status).toBe(404);
    });

    it('takes the old slug off air when republished under a new slug', async () => {
      await saveLayout(owner, layoutPayload({ layoutId, screenSlug: 'front' })).expect(200);

      const res = await publishLayout(owner, layoutId);
      expect(res.status).toBe(200);
      expect(res.body.data.liveUrl).toBe('https://screen.test/gold-house/front');

      expect((await getLive('gold-house', 'lobby')).status).toBe(404);
      const live = await getLive('gold-house', 'front');
      expect(live.status).toBe(200);
      expect(live.body.data.layout.screenSlug).toBe('front');

      const records = await ScreenRecord.find({ layoutId }).lean();
      expect(records.map((r) => [r.screenSlug, r.live]).sort()).toEqual([
        ['front', true],
        ['lobby', false],
      ]);
    });

    it('does not take another layout off air when republishing', async () => {
      const other = await createLayout({ screenSlug: 'window' });
      await publishLayout(owner, other.layoutId).expect(200);

      await saveLayout(owner, layoutPayload({ layoutId, screenSlug: 'front' })).expect(200);
      await publishLayout(owner, layoutId).expect(200);

      expect((await getLive('gold-house', 'window')).status).toBe(200);
    });
  });

  describe('DELETE /layouts/:layoutId', () => {
    it('deletes the layout, its published versions and takes the screen off air', async () => {
      const { layoutId } = await createLayout();
      await publishLayout(owner, layoutId).expect(200);

      const res = await api().delete(`/api/marketplace/layouts/${layoutId}`).set(owner.auth);

      expect(res.status).toBe(200);
      expect(await ScreenLayout.countDocuments({ layoutId })).toBe(0);
      expect(await PublishedLayoutVersion.countDocuments({ layoutId })).toBe(0);
      expect(await ScreenRecord.countDocuments({ live: true })).toBe(0);
      expect((await getLive('gold-house', 'lobby')).status).toBe(404);

      const list = await api().get('/api/marketplace/layouts').set(owner.auth);
      expect(list.body.data).toEqual([]);
    });

    it('responds 200 even when the layout does not exist', async () => {
      const res = await api()
        .delete('/api/marketplace/layouts/layout_does_not_exist')
        .set(owner.auth);
      expect(res.status).toBe(200);
    });

    it('lets the freed slug be reused and published by a new layout', async () => {
      const first = await createLayout();
      await publishLayout(owner, first.layoutId).expect(200);
      await api().delete(`/api/marketplace/layouts/${first.layoutId}`).set(owner.auth).expect(200);

      const second = await createLayout({ name: 'Replacement' });
      await publishLayout(owner, second.layoutId).expect(200);

      const live = await getLive('gold-house', 'lobby');
      expect(live.status).toBe(200);
      expect(live.body.data.layout.name).toBe('Replacement');
    });
  });
});

describe('PATCH /merchant/:merchantId/status (approval)', () => {
  it('is forbidden for regular users', async () => {
    const owner = await createMerchantUser({ merchantStatus: 'Pending' });
    const res = await api()
      .patch(`/api/marketplace/merchant/${owner.merchant!.merchantId}/status`)
      .set(owner.auth)
      .send({ status: 'Active' });
    expect(res.status).toBe(403);
    expect((await Merchant.findById(owner.merchant!._id))!.status).toBe('Pending');
  });

  it('lets an admin activate a merchant, which then can publish', async () => {
    const owner = await createMerchantUser({ merchantStatus: 'Pending' });
    const admin = await createMerchantUser({ role: 'admin', withoutMerchant: true });
    const created = await saveLayout(owner, layoutPayload()).expect(200);
    await publishLayout(owner, created.body.data.layoutId).expect(400);

    const res = await api()
      .patch(`/api/marketplace/merchant/${owner.merchant!.merchantId}/status`)
      .set(admin.auth)
      .send({ status: 'Active' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('Active');

    await publishLayout(owner, created.body.data.layoutId).expect(200);
  });

  it('rejects an invalid status with 400', async () => {
    const owner = await createMerchantUser();
    const admin = await createMerchantUser({ role: 'admin', withoutMerchant: true });
    const res = await api()
      .patch(`/api/marketplace/merchant/${owner.merchant!.merchantId}/status`)
      .set(admin.auth)
      .send({ status: 'Approved' });
    expect(res.status).toBe(400);
  });
});
