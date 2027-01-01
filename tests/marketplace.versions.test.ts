import { beforeEach, describe, expect, it } from 'vitest';
import ScreenLayout from '../src/models/ScreenLayout';
import { PublishedLayoutVersion } from '../src/models/PublishedScreen';
import {
  api,
  createMerchantUser,
  getLive,
  layoutPayload,
  MerchantUser,
  publishLayout,
  saveLayout,
} from './helpers/factories';

const listVersions = (owner: MerchantUser, layoutId: string) =>
  api().get(`/api/marketplace/layouts/${layoutId}/versions`).set(owner.auth);

const restoreVersion = (owner: MerchantUser, layoutId: string, version: number | string) =>
  api()
    .post(`/api/marketplace/layouts/${layoutId}/versions/${version}/restore`)
    .set(owner.auth)
    .send({});

describe('layout version history', () => {
  let owner: MerchantUser;
  let layoutId: string;

  /** Saves the working copy with the given overrides and publishes it. */
  const saveAndPublish = async (overrides: Record<string, unknown>) => {
    await saveLayout(owner, layoutPayload({ layoutId, ...overrides })).expect(200);
    await publishLayout(owner, layoutId).expect(200);
  };

  beforeEach(async () => {
    owner = await createMerchantUser({ merchantSlug: 'gold-house', maxScreens: 3 });
    const created = await saveLayout(
      owner,
      layoutPayload({ name: 'V1 name', header: { layout: 'classic', title: 'v1' } })
    ).expect(200);
    layoutId = created.body.data.layoutId;
    await publishLayout(owner, layoutId).expect(200);
  });

  describe('GET /layouts/:layoutId/versions', () => {
    it('lists published versions newest first with the contract fields', async () => {
      await saveAndPublish({
        name: 'V2 name',
        screenSlug: 'lobby-two',
        header: { layout: 'modern', title: 'v2' },
      });

      const res = await listVersions(owner, layoutId);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual([
        {
          version: 2,
          createdAt: expect.any(String),
          name: 'V2 name',
          screenSlug: 'lobby-two',
          theme: 'modern',
        },
        {
          version: 1,
          createdAt: expect.any(String),
          name: 'V1 name',
          screenSlug: 'lobby',
          theme: 'classic',
        },
      ]);
      expect(Number.isNaN(Date.parse(res.body.data[0].createdAt))).toBe(false);
    });

    it('returns an empty list for a layout that was never published', async () => {
      const draft = await saveLayout(owner, layoutPayload({ screenSlug: 'draft-only' })).expect(
        200
      );

      const res = await listVersions(owner, draft.body.data.layoutId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: [] });
    });

    it('returns at most 20 versions', async () => {
      const merchantId = owner.merchant!.merchantId;
      await PublishedLayoutVersion.insertMany(
        Array.from({ length: 24 }, (_, i) => ({
          layoutId,
          merchantId,
          version: i + 2,
          snapshot: { name: `v${i + 2}`, screenSlug: 'lobby', header: { layout: 'classic' } },
        }))
      );

      const res = await listVersions(owner, layoutId);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(20);
      expect(res.body.data[0].version).toBe(25);
      expect(res.body.data[19].version).toBe(6);
    });

    it('returns empty strings when a snapshot is missing optional fields', async () => {
      await PublishedLayoutVersion.create({
        layoutId,
        merchantId: owner.merchant!.merchantId,
        version: 2,
        snapshot: { legacy: true },
      });

      const res = await listVersions(owner, layoutId);

      expect(res.body.data[0]).toMatchObject({ version: 2, name: '', screenSlug: '', theme: '' });
    });

    it('returns 404 for an unknown layout', async () => {
      const res = await listVersions(owner, 'layout_does_not_exist');
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });

    it('requires authentication', async () => {
      const res = await api().get(`/api/marketplace/layouts/${layoutId}/versions`);
      expect(res.status).toBe(401);
    });
  });

  describe('POST /layouts/:layoutId/versions/:version/restore', () => {
    it('copies the snapshot into the working copy without publishing it', async () => {
      await saveAndPublish({
        name: 'V2 name',
        header: { layout: 'modern', title: 'v2' },
        widgets: ['News'],
        styles: { accent: 'red' },
      });

      const res = await restoreVersion(owner, layoutId, 1);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        layoutId,
        name: 'V1 name',
        screenSlug: 'lobby',
        themeId: 'theme-royal',
        header: { layout: 'classic', title: 'v1' },
        body: { rows: 3 },
        widgets: ['Spot Rates', 'Clock'],
        status: 'published',
        hasUnpublishedChanges: true,
      });

      // No new version is created and the TV keeps showing the latest published version.
      expect(await PublishedLayoutVersion.countDocuments({ layoutId })).toBe(2);
      const live = await getLive('gold-house', 'lobby');
      expect(live.status).toBe(200);
      expect(live.body.data.layout.name).toBe('V2 name');
      expect(live.body.data.layout.header.layout).toBe('modern');
    });

    it('clears the pending-changes flag when restoring the version that is on air', async () => {
      await saveLayout(
        owner,
        layoutPayload({ layoutId, name: 'Unsaved draft', header: { layout: 'modern' } })
      ).expect(200);
      expect(await ScreenLayout.findOne({ layoutId }).lean()).toMatchObject({
        hasUnpublishedChanges: true,
      });

      const res = await restoreVersion(owner, layoutId, 1);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        name: 'V1 name',
        status: 'published',
        hasUnpublishedChanges: false,
      });
    });

    it('does not mark a draft layout as published', async () => {
      await ScreenLayout.updateOne({ layoutId }, { $set: { status: 'draft' } });

      const res = await restoreVersion(owner, layoutId, 1);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'draft', hasUnpublishedChanges: false });
    });

    it('goes live once the restored working copy is published', async () => {
      await saveAndPublish({ name: 'V2 name', header: { layout: 'modern' } });
      await restoreVersion(owner, layoutId, 1).expect(200);

      await publishLayout(owner, layoutId).expect(200);

      const live = await getLive('gold-house', 'lobby');
      expect(live.body.data.layout.name).toBe('V1 name');
      const layout = await ScreenLayout.findOne({ layoutId }).lean();
      expect(layout).toMatchObject({ status: 'published', hasUnpublishedChanges: false });
    });

    it('returns 409 when the version slug is now used by another layout', async () => {
      // Move this layout to a new slug, then let a second layout take the old one.
      await saveAndPublish({ screenSlug: 'moved' });
      await saveLayout(owner, layoutPayload({ name: 'Other', screenSlug: 'lobby' })).expect(200);

      const res = await restoreVersion(owner, layoutId, 1);

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      const layout = await ScreenLayout.findOne({ layoutId }).lean();
      expect(layout).toMatchObject({ screenSlug: 'moved', hasUnpublishedChanges: false });
    });

    it('allows restoring a slug the same layout still uses', async () => {
      await saveAndPublish({ name: 'V2 name' });

      const res = await restoreVersion(owner, layoutId, 1);

      expect(res.status).toBe(200);
      expect(res.body.data.screenSlug).toBe('lobby');
    });

    it.each(['99', '0', 'abc', '1.5', '-1'])('returns 404 for version "%s"', async (version) => {
      const before = await ScreenLayout.findOne({ layoutId }).lean();

      const res = await restoreVersion(owner, layoutId, version);

      expect(res.status).toBe(404);
      const after = await ScreenLayout.findOne({ layoutId }).lean();
      expect(after).toEqual(before);
    });

    it('returns 404 for an unknown layout', async () => {
      const res = await restoreVersion(owner, 'layout_does_not_exist', 1);
      expect(res.status).toBe(404);
    });
  });

  describe('tenant isolation', () => {
    let intruder: MerchantUser;
    beforeEach(async () => {
      intruder = await createMerchantUser({ merchantSlug: 'intruder-gold', maxScreens: 2 });
    });

    it("does not list another merchant's versions", async () => {
      const res = await listVersions(intruder, layoutId);

      expect(res.status).toBe(404);
      expect(res.body.data).toBeUndefined();
    });

    it("cannot restore another merchant's layout", async () => {
      await saveAndPublish({ name: 'V2 name' });

      const res = await restoreVersion(intruder, layoutId, 1);

      expect(res.status).toBe(404);
      const layout = await ScreenLayout.findOne({ layoutId }).lean();
      expect(layout).toMatchObject({ name: 'V2 name', hasUnpublishedChanges: false });
    });

    it("cannot restore another merchant's version into its own layout", async () => {
      const own = await saveLayout(
        intruder,
        layoutPayload({ name: 'Intruder screen', screenSlug: 'mine' })
      ).expect(200);
      const ownLayoutId = own.body.data.layoutId;
      // Plant a version record claiming the intruder's layoutId but the owner's merchantId.
      await PublishedLayoutVersion.create({
        layoutId: ownLayoutId,
        merchantId: owner.merchant!.merchantId,
        version: 1,
        snapshot: { name: 'Leaked', screenSlug: 'leak', header: { layout: 'classic' } },
      });

      const res = await restoreVersion(intruder, ownLayoutId, 1);
      const list = await listVersions(intruder, ownLayoutId);

      expect(res.status).toBe(404);
      expect(list.body.data).toEqual([]);
    });

    it('lets a merchant without a merchant profile get 404, not 500', async () => {
      const noMerchant = await createMerchantUser({ withoutMerchant: true });

      expect((await listVersions(noMerchant, layoutId)).status).toBe(404);
      expect((await restoreVersion(noMerchant, layoutId, 1)).status).toBe(404);
    });
  });
});
