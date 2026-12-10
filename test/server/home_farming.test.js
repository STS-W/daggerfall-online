import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realmJoinAt } from '../realmSeat.mjs';
import { standService, T0 } from '../accountDb.mjs';
import { farmBeds, farmProperty, FARM_GROW_S, FARM_YIELD } from '../../src/net/farmLaw.js';

test('farm owner plants existing stock, waits real time, harvests once and replants the bed', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService();
  const owner = await registered('Farmer');
  const visitor = await registered('Visitor');
  const mapId = 20320547,
    buildingKey = 6;
  const profile = farmProperty(mapId, buildingKey);
  const home = await seatHome(owner, { mapId, buildingKey, region: 17, price: profile.price });
  assert.equal(home.status, 200, JSON.stringify(home.body));
  const plot = (body, who = owner) =>
    call('/v1/homes/farm', { mapId, buildingKey, character: home.character, ...body }, who.secret);
  const read = async () => (await plot({ action: 'read' })).body;
  const raw = env.DB._raw;
  raw
    .prepare('INSERT INTO prof_stores (player,char_id,material,origin,qty) VALUES(?,?,?,?,?)')
    .run(owner.id, home.character, 'food:apple', 'bought', 2);
  const stock = () =>
    raw
      .prepare('SELECT qty FROM prof_stores WHERE player=? AND char_id=? AND origin=? AND material=?')
      .get(owner.id, home.character, 'bought', 'food:apple').qty;
  const bed = async (id) => (await read()).beds.find((b) => b.id === id);
  assert.equal((await plot({ action: 'read' }, visitor)).body.error, 'no-home');
  assert.equal((await read()).beds.length, farmBeds(profile).length);
  const built = await bed('crop3');
  assert.equal(built.ready, now + FARM_GROW_S);
  assert.equal((await plot({ action: 'harvest', slot: 'crop3', revision: 0 })).body.error, 'farm-growing');
  const plant = { action: 'plant', slot: 'bed1', material: 'food:apple', offset: [8, 2], revision: 0 };
  assert.equal((await plot({ ...plant, material: 'food:fish' })).body.error, 'bad-crop');
  assert.equal((await plot({ ...plant, slot: 'field99' })).body.error, 'bad-bed');
  assert.equal((await plot(plant)).status, 200);
  assert.equal((await plot(plant)).body.error, 'farm-changed');
  assert.equal((await plot({ ...plant, slot: 'bed2' })).body.error, 'bad-garden-site');
  assert.equal((await plot({ ...plant, slot: 'bed2', offset: [9999, 9999] })).body.error, 'bad-garden-site');
  assert.equal(stock(), 1);
  now += FARM_GROW_S - 1;
  const harvest = { action: 'harvest', slot: 'bed1', revision: 1 };
  assert.equal((await plot(harvest)).body.error, 'farm-growing');
  now++;
  const result = await Promise.all([plot(harvest), plot(harvest)]);
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409]);
  assert.equal(stock(), 1 + FARM_YIELD);
  assert.equal((await bed('bed1')).ready, now + FARM_GROW_S);
  assert.equal((await plot({ ...plant, slot: 'crop3' })).status, 200);
  const publicTown = await call('/v1/homes/town', { mapId, character: visitor.character }, visitor.secret);
  assert.deepEqual(publicTown.body.homes.find((h) => h.buildingKey === buildingKey).plants, {
    bed1: { material: 'food:apple', offset: [8, 2] },
    crop3: 'food:apple',
  });
  assert.equal((await bed('crop3')).ready, now + FARM_GROW_S);
  // A full store leaves the bed ripe. Making room permits the same revision to succeed.
  now += FARM_GROW_S;
  raw.prepare('UPDATE prof_stores SET qty=5000 WHERE material=?').run('food:apple');
  assert.equal((await plot({ ...harvest, revision: 2 })).body.error, 'stores-full');
  raw.prepare('UPDATE prof_stores SET qty=4997 WHERE material=?').run('food:apple');
  assert.equal((await plot({ ...harvest, revision: 2 })).status, 200);
  assert.equal(stock(), 5000);
  const realm = await realmJoinAt(env, owner.secret, home.character);
  assert.equal((await call('/v1/homes/release', { mapId, buildingKey, realm }, owner.secret)).status, 200);
  assert.equal((await plot({ action: 'read' })).body.error, 'no-home');
  const resale = await seatHome(visitor, { mapId, buildingKey, region: 17, price: profile.price });
  assert.equal(resale.status, 200);
  const fresh = (await plot({ character: resale.character, action: 'read' }, visitor)).body;
  assert.deepEqual(fresh.plants, {});
  assert.equal(fresh.beds.find((b) => b.id === 'crop3').ready, now + FARM_GROW_S);
});
