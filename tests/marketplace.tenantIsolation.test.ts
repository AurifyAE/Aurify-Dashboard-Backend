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

describe('tenant isolation between merchants', () => {
  let merchantA: MerchantUser;
  let merchantB: MerchantUser;
  let layoutIdA: string;

  beforeEach(async () => {
    merchantA = await createMerchantUser({ merchantSlug: 'alpha-gold', maxScreens: 2 });
    merchantB = await createMerchantUser({ merchantSlug: 'beta-gold', maxScreens: 2 });

    const created = await saveLayout(merchantA, layoutPayload({ name: 'A screen' })).expect(200);
    layoutIdA = created.body.data.layoutId;
    await publishLayout(merchantA, layoutIdA).expect(200);
  });

  const layoutA = () => ScreenLayout.findOne({ layoutId: layoutIdA }).lean();

  it("does not list merchant A's layouts to merchant B", async () => {
    await saveLayout(merchantB, layoutPayload({ name: 'B screen' })).expect(200);

    const res = await api().get('/api/marketplace/layouts').set(merchantB.auth);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('B screen');
    expect(res.body.data.map((l: { layoutId: string }) => l.layoutId)).not.toContain(layoutIdA);
  });

  it("cannot overwrite merchant A's layout by sending its layoutId", async () => {
    const before = await layoutA();

    const res = await saveLayout(
      merchantB,
      layoutPayload({ layoutId: layoutIdA, name: 'Hijacked', header: { title: 'pwned' } })
    );

    // The upsert is scoped to B's merchantId, so it tries to insert a second document with
    // A's layoutId and hits the unique index.
    expect(res.status).toBe(409);
    const after = await layoutA();
    expect(after).toMatchObject({
      merchantId: merchantA.merchant!.merchantId,
      name: 'A screen',
      header: before!.header,
      status: 'published',
      hasUnpublishedChanges: false,
    });
    expect(await ScreenLayout.countDocuments({ merchantId: merchantB.merchant!.merchantId })).toBe(
      0
    );
  });

  it("cannot delete merchant A's layout", async () => {
    const res = await api().delete(`/api/marketplace/layouts/${layoutIdA}`).set(merchantB.auth);

    // The delete is a scoped no-op that still reports success.
    expect(res.status).toBe(200);
    expect(await layoutA()).not.toBeNull();
    expect(await PublishedLayoutVersion.countDocuments({ layoutId: layoutIdA })).toBe(1);
    expect(await ScreenRecord.countDocuments({ layoutId: layoutIdA, live: true })).toBe(1);
    expect((await getLive('alpha-gold', 'lobby')).status).toBe(200);
  });

  it("cannot publish merchant A's layout", async () => {
    const res = await publishLayout(merchantB, layoutIdA);

    expect(res.status).toBe(404);
    expect(await PublishedLayoutVersion.countDocuments({ layoutId: layoutIdA })).toBe(1);
    expect(await ScreenRecord.countDocuments({ merchantId: merchantB.merchant!.merchantId })).toBe(
      0
    );
    expect((await getLive('beta-gold', 'lobby')).status).toBe(404);
  });

  it("cannot reach merchant A's screen through merchant B's live URL", async () => {
    expect((await getLive('alpha-gold', 'lobby')).status).toBe(200);
    expect((await getLive('beta-gold', 'lobby')).status).toBe(404);
  });

  it("never serves merchant B's data on merchant A's live URL", async () => {
    const created = await saveLayout(
      merchantB,
      layoutPayload({ name: 'B screen', screenSlug: 'lobby' })
    ).expect(200);
    await publishLayout(merchantB, created.body.data.layoutId).expect(200);

    const liveA = await getLive('alpha-gold', 'lobby');
    const liveB = await getLive('beta-gold', 'lobby');

    expect(liveA.body.data.layout.name).toBe('A screen');
    expect(liveA.body.data.merchant.slug).toBe('alpha-gold');
    expect(liveB.body.data.layout.name).toBe('B screen');
    expect(liveB.body.data.merchant.slug).toBe('beta-gold');
  });

  it("does not count merchant A's slugs when B checks availability", async () => {
    const res = await api()
      .get('/api/marketplace/screens/check-slug')
      .query({ slug: 'lobby' })
      .set(merchantB.auth);
    expect(res.body.data.available).toBe(true);
  });

  it("does not count merchant A's layouts against B's screen limit", async () => {
    await saveLayout(merchantA, layoutPayload({ screenSlug: 'second' })).expect(200);
    await saveLayout(merchantB, layoutPayload({ screenSlug: 'one' })).expect(200);
    await saveLayout(merchantB, layoutPayload({ screenSlug: 'two' })).expect(200);
  });

  it("cannot change merchant A's status (admin-only route)", async () => {
    const res = await api()
      .patch(`/api/marketplace/merchant/${merchantA.merchant!.merchantId}/status`)
      .set(merchantB.auth)
      .send({ status: 'Suspended' });

    expect(res.status).toBe(403);
    expect((await Merchant.findById(merchantA.merchant!._id))!.status).toBe('Active');
  });
});
