import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROF_XP_MAX } from '../../src/net/professionLaw.js';
import { realmJoinAt } from '../realmSeat.mjs';
import { standService, T0 } from '../accountDb.mjs';
import { farmBeds, farmProperty, FARM_GROW_S, FARM_YIELD } from '../../src/net/farmLaw.js';

test('farm owner plants existing stock, waits real time, harvests once and replants the bed', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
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
  assert.equal((await plot({ action: 'harvest', slot: 'crop3', revision: 0 })).body.error, 'bad-bed');
  const plant = { action: 'plant', slot: 'bed1', material: 'food:apple', offset: [8, 2], revision: 0 };
  assert.equal((await plot({ ...plant, material: 'food:fish' })).body.error, 'bad-crop');
  assert.equal((await plot({ ...plant, slot: 'field99' })).body.error, 'bad-bed');
  assert.equal((await plot(plant)).status, 200);
  assert.equal((await plot(plant)).body.error, 'farm-changed');
  assert.equal((await plot({ ...plant, slot: 'bed2' })).body.error, 'bad-garden-site');
  assert.equal((await plot({ ...plant, slot: 'bed2', offset: [9999, 9999] })).body.error, 'bad-garden-site');
  assert.equal(stock(), 1);
  now += FARM_GROW_S - 1;
  const harvest = {
    action: 'pick',
    slot: 'bed1',
    revision: 1,
    plant: 0,
    ready: T0 + FARM_GROW_S,
    method: 'hand',
    act: { clean: false },
  };
  const xpRow = () =>
    raw
      .prepare("SELECT xp,farm_xp_tenths FROM prof_tracks WHERE player=? AND char_id=? AND profession='herbalism'")
      .get(owner.id, home.character);
  const status = async () => (await plot({ action: 'status' })).body;
  assert.equal((await plot({ ...harvest, method: 'basket' })).body.error, 'farm-tool');
  assert.equal((await plot({ ...harvest, plant: 4 })).body.error, 'bad-crop');
  assert.equal((await plot(harvest)).body.error, 'farm-growing');
  now++;
  const result = await Promise.all([plot(harvest), plot(harvest)]);
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409]);
  assert.equal(stock(), 1 + FARM_YIELD);
  assert.equal((await status()).picks[0].ready_at, now + FARM_GROW_S);
  assert.equal(xpRow().xp, 1);
  assert.equal(xpRow().farm_xp_tenths, 5);
  assert.equal((await plot({ ...harvest, plant: 1 })).body.xp, 2);
  assert.equal(xpRow().xp, 3);
  assert.equal(xpRow().farm_xp_tenths, 0);
  assert.equal((await status()).picks.length, 2);
  assert.equal((await plot({ ...harvest, method: 'basket', plant: 2 })).body.error, 'farm-tool');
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
  assert.equal((await plot(harvest)).body.error, 'farm-changed');
  const ripeAgain = { ...harvest, ready: now };
  assert.equal((await plot(ripeAgain)).body.error, 'stores-full');
  assert.equal(xpRow().xp, 3);
  raw.prepare('UPDATE prof_stores SET qty=4999 WHERE material=?').run('food:apple');
  assert.equal((await plot(ripeAgain)).status, 200);
  assert.equal(stock(), 5000);
  assert.equal((await plot({ ...plant, revision: 1 })).status, 200);
  assert.deepEqual((await status()).picks, []);
  assert.equal((await plot({ ...harvest, plant: 2 })).body.error, 'farm-changed');
  const realm = await realmJoinAt(env, owner.secret, home.character);
  assert.equal((await call('/v1/homes/release', { mapId, buildingKey, realm }, owner.secret)).status, 200);
  assert.equal((await plot({ action: 'read' })).body.error, 'no-home');
  const resale = await seatHome(visitor, { mapId, buildingKey, region: 17, price: profile.price });
  assert.equal(resale.status, 200);
  const fresh = (await plot({ character: resale.character, action: 'read' }, visitor)).body;
  assert.deepEqual(fresh.plants, {});
  assert.equal(fresh.beds.find((b) => b.id === 'crop3').ready, now + FARM_GROW_S);
});

test('a higher-tier plant requires rank and sickle, pays the clean or bruised wild XP fraction and stops at the XP cap', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on', FIRMAMENT_OPEN: 'on' });
  const owner = await registered('Herbalist'),
    mapId = 20320547,
    buildingKey = 6;
  const profile = farmProperty(mapId, buildingKey);
  const { character } = await seatHome(owner, { mapId, buildingKey, region: 17, price: profile.price });
  const plot = (op) => call('/v1/homes/farm', { mapId, buildingKey, character, ...op }, owner.secret);
  const raw = env.DB._raw;
  raw
    .prepare("INSERT INTO prof_stores(player,char_id,material,origin,qty) VALUES(?,?,'p1:19','own',1)")
    .run(owner.id, character);
  assert.equal(
    (await plot({ action: 'plant', slot: 'bed1', revision: 0, material: 'p1:19', offset: [8, 2] })).status,
    200,
  );
  now += FARM_GROW_S;
  const pick = {
    action: 'pick',
    slot: 'bed1',
    plant: 0,
    revision: 1,
    ready: now,
    method: 'sickle',
    act: { clean: true, bruised: false },
  };
  assert.equal((await plot({ ...pick, method: 'hand' })).body.error, 'farm-tool');
  assert.equal((await plot(pick)).body.error, 'prof-rank');
  raw
    .prepare("INSERT INTO prof_tracks(player,char_id,profession,xp,updated_at) VALUES(?,?,'herbalism',1000,?)")
    .run(owner.id, character, now);
  // Path of the Hand gives +4% wild Herbalism XP.
  raw
    .prepare(
      "INSERT INTO firmament(player,char_id,tree,updated_at) VALUES(?,?,'rt.start|rt.lr1,rt.lg0,wr.lgx,wr.xr2,wr.xr1,wr.x,wr.w,wr.bt',?)",
    )
    .run(owner.id, character, now);
  const fraction = () =>
    raw
      .prepare("SELECT farm_xp_tenths FROM prof_tracks WHERE player=? AND char_id=? AND profession='herbalism'")
      .get(owner.id, character).farm_xp_tenths;
  const clean = (await plot(pick)).body;
  assert.deepEqual([clean.qty, clean.xp, fraction()], [1, 4, 6]); // 45 wild XP + 4% = 46.
  const bruised = (await plot({ ...pick, plant: 1, act: { clean: true, bruised: true } })).body;
  assert.deepEqual([bruised.qty, bruised.xp, fraction()], [1, 3, 7]); // 31 wild XP and 6 tenths carried.
  raw
    .prepare("UPDATE prof_tracks SET xp=? WHERE player=? AND char_id=? AND profession='herbalism'")
    .run(PROF_XP_MAX - 1, owner.id, character);
  const finalPicks = await Promise.all([2, 3].map((plant) => plot({ ...pick, plant })));
  assert.ok(finalPicks.every((r) => r.status === 200 && r.body.qty === 1 && r.body.track.xp === PROF_XP_MAX));
  assert.deepEqual(finalPicks.map((r) => r.body.xp).sort(), [0, 1]);
});
