import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { FT, FORAGING_GROUP } from '../../src/systems/foraging/foragingLaw.js';
import { BAG_TEMPLATE } from '../../src/net/bagLaw.js';
import assert from 'node:assert/strict';
import { PROF_XP_MAX, STORES_MAX, xpForRank } from '../../src/net/professionLaw.js';
import { realmJoinAt, realmAt, layRecord, recordOf } from '../realmSeat.mjs';
import { standService, T0 } from '../accountDb.mjs';
import { farmProperty, farmSpot } from '../../src/net/farmLaw.js';

const DAY_S = 86_400;
test('existing livestock cooldowns lose one day while planted crops keep their deadline', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE home_crop_picks(slot TEXT, ready_at INTEGER)');
    const now = db.prepare('SELECT unixepoch() AS t').get().t;
    const insert = db.prepare('INSERT INTO home_crop_picks VALUES (?,?)');
    for (const [slot, remaining] of [
      ['animal-sheep', DAY_S / 2],
      ['stock', 2 * DAY_S],
      ['bed1', 3 * DAY_S],
      ['crop8', DAY_S],
      ['animal-pig', -1],
    ])
      insert.run(slot, now + remaining);
    db.exec(
      readFileSync(new URL('../../server-account/migrations/0239_livestock_respawn.sql', import.meta.url), 'utf8'),
    );
    assert.deepEqual(
      db
        .prepare('SELECT ready_at FROM home_crop_picks ORDER BY rowid')
        .all()
        .map((r) => r.ready_at - now),
      [-DAY_S / 2, DAY_S, 3 * DAY_S, DAY_S, -1],
    );
  } finally {
    db.close();
  }
});
const apple = { group: 'UselessItems2', templateIndex: 1608, stackCount: 3 };
const sickle = { group: FORAGING_GROUP, templateIndex: FT.Sickle, currentCondition: 10 };
const rose = { group: 'PlantIngredients1', templateIndex: 19, stackCount: 1 };

test('a farmhouse claim charges the capped spot price and refuses stale or above-cap quotes', async () => {
  const { call, env, seated } = await standService();
  const owner = await seated('Landowner', { save: { name: 'Landowner', level: 9, goldPieces: 600_000, items: [] } });
  const claim = (price) =>
    call(
      '/v1/homes/claim',
      {
        mapId: 39204823,
        buildingKey: 65792,
        layout: 'beautiful-villages@1.4.2',
        region: 0,
        character: owner.character,
        realm: owner.at(),
        price,
      },
      owner.secret,
    );
  assert.equal((await claim(142_200)).body.error, 'home-update');
  assert.equal((await claim(500_100)).body.error, 'home-update');
  assert.equal((await claim(500_000)).status, 200);
  assert.equal(recordOf(env, owner.character).goldPieces, 100_000);
});

test('the two owners at Garin Manor can plant and harvest only their own half of the field block', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const mapId = 68575045,
    layout = 'beautiful-villages@1.4.2';
  const requests = [];
  for (const [name, buildingKey] of [
    ['Farmhand', 256],
    ['ManorOwner', 65536],
  ]) {
    const account = await registered(name);
    const profile = farmProperty(mapId, buildingKey, layout);
    const seat = await seatHome(account, { mapId, buildingKey, layout, region: 0, price: profile.price });
    assert.equal(seat.status, 200);
    const { character } = seat;
    layRecord(env, character, { ...recordOf(env, character), items: [{ ...apple }] });
    requests.push((op) =>
      call('/v1/homes/farm', { mapId, buildingKey, character, realm: realmAt(env, character), ...op }, account.secret),
    );
  }
  const seed = { action: 'plant', slot: 'field9', material: 'food:apple', source: 'items', index: 0, revision: 0 };
  for (const [i, own, other] of [
    [0, 197, 198],
    [1, 198, 197],
  ]) {
    assert.equal((await requests[i]({ ...seed, plant: other })).body.error, 'bad-crop');
    assert.equal((await requests[i]({ ...seed, plant: own })).status, 200);
  }
  now += 2 * DAY_S;
  for (const [i, own, other] of [
    [0, 197, 198],
    [1, 198, 197],
  ]) {
    const pick = { action: 'pick', slot: 'field9', method: 'hand', ready: now, revision: 1 };
    assert.equal((await requests[i]({ ...pick, plant: other })).body.error, 'bad-crop');
    assert.equal((await requests[i]({ ...pick, plant: own })).body.qty, 1);
  }
});

test('Dermir Manor refuses the former owner a distant field, even with saved crops from the old boundary', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const mapId = 720740492,
    layout = 'beautiful-villages@1.4.2';
  const farmer = await registered('Farmer'),
    resident = await registered('Resident');
  const tend = async (player, buildingKey) => {
    const { status, character } = await seatHome(player, {
      mapId,
      layout,
      buildingKey,
      region: 51,
      price: farmProperty(mapId, buildingKey, layout).price,
    });
    assert.equal(status, 200);
    return (body) => call('/v1/homes/farm', { mapId, buildingKey, character, ...body }, player.secret);
  };
  const farmhouse = await tend(farmer, 66048);
  env.DB._raw
    .prepare('UPDATE homes SET farm_plots=? WHERE map_id=? AND building_key=?')
    .run(
      JSON.stringify({ field0: { spots: { 0: { material: 'food:apple', revision: 1, ready: T0 } } } }),
      mapId,
      66048,
    );
  const pick = { action: 'pick', slot: 'field0', plant: 0, revision: 1, ready: T0, method: 'hand' };
  assert.equal((await farmhouse(pick)).body.error, 'bad-bed');
  const manorHouse = await tend(resident, 65793);
  now += 2 * DAY_S;
  assert.equal((await manorHouse({ ...pick, revision: 0, ready: now })).body.qty, 1);
  assert.equal((await farmhouse({ ...pick, slot: 'field2', revision: 0, ready: now })).body.qty, 1);
});

test('plant one carried item at the chosen spot, replace it permanently, and regrow after repeated picks', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const owner = await registered('Farmer'),
    visitor = await registered('Visitor');
  const mapId = 20320547,
    buildingKey = 6;
  const { character } = await seatHome(owner, {
    mapId,
    buildingKey,
    region: 17,
    price: farmProperty(mapId, buildingKey).price,
  });
  const raw = env.DB._raw;
  const plot = (op, who = owner) =>
    call(
      '/v1/homes/farm',
      { mapId, buildingKey, character, ...(op.action === 'place-garden' && { realm: realmAt(env, character) }), ...op },
      who.secret,
    );
  const status = async () => (await plot({ action: 'status' })).body;
  const spot = async (slot, plant) =>
    farmSpot(
      (await status()).beds.find((b) => b.id === slot),
      plant,
    );
  const stores = () =>
    raw.prepare('SELECT SUM(qty) AS qty FROM prof_stores WHERE player=? AND char_id=?').get(owner.id, character).qty;
  const seed = {
    action: 'plant',
    slot: 'bed1',
    plant: 0,
    revision: 0,
    material: 'food:apple',
    source: 'items',
    index: 0,
  };
  const plant = (op = seed) => plot({ ...op, realm: realmAt(env, character) });
  const place = { action: 'place-garden', offset: [8, 2] };
  layRecord(env, character, {
    ...recordOf(env, character),
    items: [apple, { group: 'UselessItems2', templateIndex: BAG_TEMPLATE }],
    bagItems: [rose],
    wagonItems: [apple],
  });
  raw
    .prepare("INSERT INTO prof_stores(player,char_id,material,origin,qty) VALUES(?,?,'food:apple','bought',5)")
    .run(owner.id, character);
  raw
    .prepare("INSERT INTO prof_carried(player,char_id,material,origin,qty) VALUES(?,?,'food:apple','bought',3)")
    .run(owner.id, character);
  assert.equal((await plot({ action: 'status' }, visitor)).body.error, 'no-home');
  const initial = await status();
  assert.ok(initial.stamp);
  assert.equal((await plot({ action: 'status', stamp: initial.stamp })).body.unchanged, true);
  assert.equal((await plot({ ...place, offset: [9999, 9999] })).body.error, 'bad-garden-site');
  const placed = await plot(place);
  assert.equal(placed.status, 200);
  seed.gardenId = placed.body.plants.bed1.gardenId;
  assert.ok(seed.gardenId);
  assert.equal((await plot(place)).body.error, 'bad-garden-site');
  assert.equal((await plant({ ...seed, source: 'wagonItems' })).body.error, 'farm-item-gone');
  assert.equal((await plant({ ...seed, index: 99 })).body.error, 'farm-item-gone');
  assert.equal((await plant({ ...seed, qty: 2 })).body.error, 'bad-crop');
  assert.equal((await plant({ ...seed, plant: 4 })).body.error, 'bad-crop');
  assert.equal((await plant({ ...seed, material: 'food:fish' })).body.error, 'bad-crop');
  assert.equal((await plant({ ...seed, source: 'prof_stores' })).body.error, 'farm-item-gone');
  assert.equal((await plot({ action: 'take', slot: 'bed1', plant: 0 })).body.error, 'bad-bed');
  const at = realmAt(env, character);
  const results = await Promise.all([plot({ ...seed, realm: at }), plot({ ...seed, realm: at })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await plot({ ...seed, realm: at })).body.seq, at.seq + 1);
  assert.equal(recordOf(env, character).items[0].stackCount, 2);
  assert.equal(stores(), 5);
  assert.equal((await spot('bed1', 1)).material, null);
  assert.equal((await spot('bed1', 0)).ready, T0 + 2 * DAY_S);
  assert.equal((await plant()).body.error, 'farm-changed');
  const pick = {
    action: 'pick',
    slot: 'bed1',
    gardenId: seed.gardenId,
    plant: 0,
    revision: 1,
    ready: T0 + 2 * DAY_S,
    method: 'hand',
  };
  now += 2 * DAY_S - 1;
  assert.equal((await plot(pick)).body.error, 'farm-growing');
  now++;
  assert.equal((await plot({ ...pick, method: 'basket' })).body.error, 'farm-tool');
  const picks = await Promise.all([plot(pick), plot(pick)]);
  assert.deepEqual(picks.map((r) => r.status).sort(), [200, 409]);
  assert.equal(stores(), 6);
  assert.equal((await spot('bed1', 0)).material, 'food:apple');
  assert.equal(recordOf(env, character).items[0].stackCount, 2);
  assert.equal((await status()).picks[0].ready_at, now + 2 * DAY_S);
  now += 2 * DAY_S;
  raw.prepare("UPDATE prof_stores SET qty=5000 WHERE material='food:apple'").run();
  assert.equal((await plot({ ...pick, ready: now })).body.error, 'stores-full');
  raw.prepare("UPDATE prof_stores SET qty=6 WHERE material='food:apple'").run();
  assert.equal((await plot({ ...pick, ready: now })).body.xp, 2);
  await plant({ ...seed, plant: 1 });
  const neighbor = await spot('bed1', 1);
  now += 30;
  const swap = { ...seed, source: 'bagItems', material: 'p1:19', revision: 1 };
  assert.equal((await plant(swap)).status, 200);
  assert.deepEqual(recordOf(env, character).bagItems, []);
  assert.equal(recordOf(env, character).items[0].stackCount, 1);
  assert.equal(stores(), 7);
  assert.equal((await spot('bed1', 0)).ready, now + 4 * DAY_S);
  assert.equal((await status()).picks.length, 0);
  assert.deepEqual(await spot('bed1', 1), neighbor);
  assert.equal((await plot(pick)).body.error, 'farm-changed');
  const fieldPick = { slot: 'crop3', plant: 1, revision: 0, ready: T0 + 2 * DAY_S, action: 'pick', method: 'hand' };
  assert.equal((await plot(fieldPick)).status, 200);
  assert.equal((await plant({ ...seed, slot: 'crop3' })).status, 200);
  assert.equal((await status()).picks.find((p) => p.slot === 'crop3' && p.plant === 1).ready_at, now + 2 * DAY_S);
  assert.equal((await spot('crop3', 1)).revision, 0);
  const town = await call('/v1/homes/town', { mapId, character: visitor.character }, visitor.secret);
  assert.deepEqual(town.body.homes.find((h) => h.buildingKey === buildingKey).plants, {
    bed1: { gardenId: seed.gardenId, offset: [8, 2], spots: { 0: 'p1:19', 1: 'food:apple' } },
    crop3: { spots: { 0: 'food:apple' } },
  });
  const realm = await realmJoinAt(env, owner.secret, character);
  assert.equal((await call('/v1/homes/release', { mapId, buildingKey, realm }, owner.secret)).status, 200);
  assert.equal((await plot({ action: 'status' })).body.error, 'no-home');
  const resale = await seatHome(visitor, {
    mapId,
    buildingKey,
    region: 17,
    price: farmProperty(mapId, buildingKey).price,
  });
  const fresh = await plot({ action: 'status', character: resale.character }, visitor);
  assert.deepEqual(fresh.body.picks, []);
  assert.equal(
    fresh.body.beds.some((b) => b.id === 'bed1'),
    false,
  );
});

test('a tier 3 replacement regrows in six days and yields two units when the picker takes Gardener', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, env, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const owner = await registered('Gardener');
  const mapId = 20320547,
    buildingKey = 6;
  const { character } = await seatHome(owner, {
    mapId,
    buildingKey,
    region: 17,
    price: farmProperty(mapId, buildingKey).price,
  });
  const plot = (op) =>
    call(
      '/v1/homes/farm',
      {
        mapId,
        buildingKey,
        character,
        slot: 'crop5',
        plant: 0,
        ...(op.method === 'sickle' && { realm: realmAt(env, character) }),
        ...op,
      },
      owner.secret,
    );
  const bed = async () => (await plot({ action: 'status' })).body.beds.find((b) => b.id === 'crop5');
  assert.equal((await bed()).ready, T0 + 4 * DAY_S);

  now += DAY_S;
  layRecord(env, character, {
    ...recordOf(env, character),
    items: [{ group: 'PlantIngredients2', templateIndex: 22 }, sickle],
  });
  const planted = await plot({
    action: 'plant',
    material: 'p2:22',
    source: 'items',
    index: 0,
    revision: 0,
    realm: realmAt(env, character),
  });
  assert.equal(planted.status, 200);
  const ready = now + 6 * DAY_S;
  assert.equal(farmSpot(await bed(), 0).ready, ready);
  env.DB._raw
    .prepare("INSERT INTO prof_tracks(player,char_id,profession,xp,updated_at) VALUES(?,?,'herbalism',?,?)")
    .run(owner.id, character, xpForRank(50), now);
  const pick = { action: 'pick', method: 'sickle', revision: 1, ready };
  now = ready - 1;
  assert.equal((await plot(pick)).body.error, 'farm-growing');
  now++;
  const harvest = (await plot(pick)).body;
  assert.equal(harvest.qty, 1);
  assert.equal(harvest.ready, now + 6 * DAY_S);
  const { picks } = (await plot({ action: 'status' })).body;
  assert.equal(picks.find((p) => p.slot === 'crop5' && p.plant === 0).ready_at, harvest.ready);

  now = harvest.ready;
  const perk = await call(
    '/v1/prof/spec',
    {
      character,
      profession: 'herbalism',
      rank: 50,
      spec: 'gardener',
      rid: 'farm-gardener',
    },
    owner.secret,
  );
  assert.equal(perk.body.track.specs[50], 'gardener');
  const stock = env.DB._raw.prepare('UPDATE prof_stores SET qty=? WHERE player=? AND char_id=? AND material=?');
  const nextPick = { ...pick, ready: now };
  stock.run(STORES_MAX - 1, owner.id, character, harvest.material);
  assert.equal((await plot(nextPick)).body.error, 'stores-full');
  stock.run(STORES_MAX - 2, owner.id, character, harvest.material);
  const attempts = await Promise.all([plot(nextPick), plot(nextPick)]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const second = attempts.find((r) => r.status === 200).body;
  assert.deepEqual([second.qty, second.store.loose, second.ready], [2, STORES_MAX, now + 6 * DAY_S]);
  assert.equal(second.dailyHarvest.harvests, 1);
  assert.equal(second.xp, harvest.xp);
  assert.equal(second.track.xp, harvest.track.xp + harvest.xp);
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
  const plot = (op) =>
    call(
      '/v1/homes/farm',
      { mapId, buildingKey, character, ...(op.method === 'sickle' && { realm: realmAt(env, character) }), ...op },
      owner.secret,
    );
  const raw = env.DB._raw;
  // A bed established before per-spot planting still supplies all four default crops.
  raw.prepare('UPDATE homes SET farm_plots=? WHERE map_id=? AND building_key=?').run(
    JSON.stringify({
      bed1: { material: 'p1:19', ready: now + 3 * DAY_S, revision: 1, offset: [8, 2], planted: true, origin: 'own' },
    }),
    mapId,
    buildingKey,
  );
  now += 3 * DAY_S;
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
  assert.equal((await plot(pick)).body.error, 'farm-tool');
  layRecord(env, character, { ...recordOf(env, character), items: [sickle] });
  const clean = (await plot(pick)).body;
  assert.equal(recordOf(env, character).items[0].currentCondition, 9);
  assert.equal(clean.ready, now + 4 * DAY_S);
  assert.deepEqual([clean.qty, clean.xp, fraction()], [1, 4, 6]); // 45 wild XP + 4% = 46.
  const bruised = (await plot({ ...pick, plant: 1, act: { clean: true, bruised: true } })).body;
  assert.deepEqual([bruised.qty, bruised.xp, fraction()], [1, 3, 7]); // 31 wild XP and 6 tenths carried.
  raw
    .prepare("UPDATE prof_tracks SET xp=? WHERE player=? AND char_id=? AND profession='herbalism'")
    .run(PROF_XP_MAX - 1, owner.id, character);
  const finalPicks = await Promise.all([2, 3].map((plant) => plot({ ...pick, plant })));
  const retry = finalPicks.findIndex((r) => r.status !== 200);
  assert.ok(retry >= 0);
  assert.equal(finalPicks[1 - retry].status, 200);
  assert.equal(recordOf(env, character).items[0].currentCondition, 7);
  finalPicks[retry] = await plot({ ...pick, plant: 2 + retry });
  assert.ok(finalPicks.every((r) => r.status === 200 && r.body.qty === 1 && r.body.track.xp === PROF_XP_MAX));
  assert.deepEqual(finalPicks.map((r) => r.body.xp).sort(), [0, 1]);
  assert.equal(recordOf(env, character).items[0].currentCondition, 6);
});

test('Vanpath sheep and purchased livestock cost 200 per head, wear a carried knife, and return after two real days', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { env, call, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const owner = await registered('Shepherd'),
    other = await registered('Neighbor');
  const mapId = 158369138,
    buildingKey = 65536,
    layout = 'beautiful-villages@1.4.2';
  const profile = farmProperty(mapId, buildingKey, layout);
  assert.equal(profile.block, 'RESIAS04.RMB');
  assert.equal(profile.animals.sheep.length, 38);
  assert.equal(profile.price, profile.base + 38 * 200);
  assert.equal(farmProperty(mapId, buildingKey), null);
  const { character, status } = await seatHome(owner, { mapId, buildingKey, layout, region: 32, price: profile.price });
  assert.equal(status, 200);
  const act = (body) =>
    call('/v1/homes/farm', { mapId, buildingKey, character, realm: realmAt(env, character), ...body }, owner.secret);
  const skin = { action: 'skin', slot: 'animal-sheep', plant: 0, ready: 0 };
  assert.equal((await act(skin)).body.error, 'farm-knife');
  assert.equal((await act({ ...skin, plant: 38 })).body.error, 'bad-animal');
  const neighboringKey = buildingKey + 1;
  const pasture = farmProperty(mapId, neighboringKey, layout);
  assert.equal(pasture.price, pasture.base + 35 * 200);
  const neighbor = await seatHome(other, {
    mapId,
    buildingKey: neighboringKey,
    layout,
    region: 32,
    price: pasture.price,
  });
  assert.equal(neighbor.status, 200);
  assert.equal((await act({ ...skin, buildingKey: neighboringKey })).body.error, 'no-home');
  const neighborSave = recordOf(env, neighbor.character);
  layRecord(env, neighbor.character, {
    ...neighborSave,
    items: [{ group: 'UselessItems2', templateIndex: 603, currentCondition: 2 }],
  });
  const theirSheep = await call(
    '/v1/homes/farm',
    {
      ...skin,
      plant: 34,
      mapId,
      buildingKey: neighboringKey,
      character: neighbor.character,
      realm: realmAt(env, neighbor.character),
    },
    other.secret,
  );
  assert.equal(theirSheep.body.material, 'hide:boar');
  const save = recordOf(env, character);
  layRecord(env, character, { ...save, items: [{ group: 'UselessItems2', templateIndex: 603, currentCondition: 3 }] });
  const first = (await act(skin)).body;
  assert.equal(first.material, 'hide:boar');
  assert.equal(first.extra, 'food:meat');
  assert.equal(first.ready, now + 2 * DAY_S);
  assert.equal(recordOf(env, character).items[0].currentCondition, 2);
  assert.equal((await act(skin)).body.error, 'animal-resting');
  const read = () => call('/v1/homes/town', { mapId }, other.secret);
  assert.equal(
    (await read()).body.homes.find((h) => h.buildingKey === buildingKey).farmRest['animal-sheep:0'],
    first.ready,
  );
  const buy = { action: 'buy-animal', species: 'chicken', offset: [-8, -8] };
  assert.equal((await act({ ...buy, offset: profile.animals.sheep[0] })).body.error, 'bad-stock-site');
  assert.equal((await act({ ...buy, offset: [1e5, 5] })).body.error, 'bad-stock-site');
  assert.equal((await act({ ...buy, offset: [40, 40] })).body.error, 'bad-stock-site');
  assert.equal(recordOf(env, character).goldPieces, save.goldPieces);
  const bought = (await act(buy)).body;
  assert.deepEqual(bought.plants.stock, [{ species: 'chicken', offset: [-8, -8] }]);
  assert.equal(recordOf(env, character).goldPieces, save.goldPieces - 200);
  assert.equal((await act(buy)).body.error, 'bad-stock-site');
  env.DB._raw
    .prepare("UPDATE prof_tracks SET spec100='butcher' WHERE profession='hunting' AND char_id=?")
    .run(character);
  const capMeat = env.DB._raw.prepare("UPDATE prof_stores SET qty=? WHERE material='food:meat' AND char_id=?");
  capMeat.run(STORES_MAX - 1, character);
  assert.equal((await act({ ...skin, slot: 'stock' })).body.error, 'stores-full');
  assert.equal(recordOf(env, character).items[0].currentCondition, 2);
  capMeat.run(1, character);
  const chicken = (await act({ ...skin, slot: 'stock' })).body;
  assert.equal(chicken.dailyHarvest.harvests, 2);
  assert.deepEqual(chicken.goods, [
    { material: 'food:meat', qty: 2 },
    { material: 'food:egg', qty: 1 },
  ]);
  const move = {
    action: 'move-farm',
    slot: 'stock',
    plant: 0,
    from: { offset: [-8, -8] },
    offset: [2.5, 12.5],
    yaw: 180,
    scale: 1.25,
  };
  assert.equal((await act({ ...move, offset: [40, 40] })).body.error, 'bad-stock-site');
  assert.deepEqual((await act(move)).body.plants.stock, [
    { species: 'chicken', offset: [2.5, 12.5], yaw: 180, scale: 1.25 },
  ]);
  assert.equal((await act(move)).body.error, 'farm-changed');
  assert.equal((await act({ ...skin, slot: 'stock' })).body.error, 'animal-resting');
  assert.equal(recordOf(env, character).goldPieces, save.goldPieces - 200);
  assert.equal(chicken.material, 'food:meat');
  assert.equal(chicken.extra, 'food:egg');
  assert.equal(chicken.xp + first.xp, 3);
  now = first.ready - 1;
  assert.equal((await act({ ...skin, ready: first.ready })).body.error, 'animal-resting');
  now++;
  assert.equal((await read()).body.homes.find((h) => h.buildingKey === buildingKey).farmRest, undefined);
  assert.equal((await act({ ...skin, ready: first.ready })).body.store.own, 2);
  assert.equal(recordOf(env, character).items.length, 0);
});

test('a garden persists its chosen size and only its actual mounds accept a planting', async () => {
  const { env, call, registered, seatHome } = await standService({ PROFESSIONS_OPEN: 'on' });
  const owner = await registered('Planter'),
    mapId = 20320547,
    buildingKey = 6;
  const { character } = await seatHome(owner, {
    mapId,
    buildingKey,
    region: 17,
    price: farmProperty(mapId, buildingKey).price,
  });
  const purse = () => recordOf(env, character).goldPieces;
  const initialGold = purse();
  const act = (body) =>
    call('/v1/homes/farm', { mapId, buildingKey, character, realm: realmAt(env, character), ...body }, owner.secret);
  for (const size of [0, 5, 1.5, null])
    assert.equal((await act({ action: 'place-garden', size, offset: [8, 2] })).body.error, 'bad-garden-site');
  assert.equal(
    (await act({ action: 'place-garden', size: 1, offset: [-14, -8], scale: 0.5 })).body.error,
    'bad-garden-site',
  );
  assert.equal(purse(), initialGold);
  assert.equal((await act({ action: 'place-garden', size: 1, offset: [-10.36, -3.2] })).body.error, 'bad-garden-site');
  const sites = [
    [-10.37, -3.2],
    [-14, 8],
    [-14, 12],
    [-10, -8],
  ];
  for (const size of [1, 2, 3, 4]) {
    const offset = sites[size - 1],
      slot = 'bed' + size;
    assert.equal((await act({ action: 'place-garden', size, offset })).status, 200);
    assert.equal((await act({ action: 'pick', slot, plant: size })).body.error, 'bad-crop');
    const bed = (await act({ action: 'status' })).body.beds.find((b) => b.id === slot);
    assert.equal(bed.size ?? 4, size);
  }
  assert.equal(purse(), initialGold - 2000);
  const fifth = { action: 'place-garden', size: 1, offset: [-10, 12], realm: realmAt(env, character) };
  assert.equal((await act(fifth)).status, 200);
  assert.equal((await act(fifth)).body.error, 'seq');
  assert.equal(purse(), initialGold - 2200);
  assert.ok((await act({ action: 'status' })).body.beds.some((b) => b.id === 'bed5'));
  const item = { group: 'MiscellaneousIngredients1', templateIndex: 63, stackCount: 1 };
  layRecord(env, character, { ...recordOf(env, character), items: [item] });
  const gardenId = (await act({ action: 'status' })).body.beds[0].gardenId;
  const sow = await act({
    gardenId,
    action: 'plant',
    slot: 'bed1',
    plant: 0,
    revision: 0,
    source: 'items',
    index: 0,
    material: 'reagent:nectar',
    realm: realmAt(env, character),
  });
  assert.equal(sow.status, 200);
  const status = (await act({ action: 'status' })).body;
  assert.equal(status.beds[0].spots[0].ready - sow.body.now, 6 * DAY_S);
  const move = { action: 'move-farm', slot: 'bed1', from: { gardenId, offset: sites[0] }, offset: [-6, 12], yaw: 90 };
  assert.equal((await act({ ...move, offset: sites[1] })).body.error, 'bad-garden-site');
  assert.equal((await act({ ...move, scale: 1.5 })).body.error, 'bad-garden-site');
  assert.equal((await act({ ...move, realm: undefined })).status, 200);
  assert.equal(purse(), initialGold - 2200);
  assert.equal((await act(move)).body.error, 'farm-changed');
  const after = (await act({ action: 'status' })).body.beds[0];
  assert.deepEqual(after.spots, status.beds[0].spots);
  assert.deepEqual([after.size, after.scale, after.yaw, after.offset], [1, undefined, 90, [-6, 12]]);
  const resize = { ...move, from: after };
  assert.equal((await act({ ...resize, size: 5 })).body.error, 'bad-garden-site');
  layRecord(env, character, { ...recordOf(env, character), goldPieces: 599 });
  assert.equal((await act({ ...resize, size: 4 })).body.error, 'realm-gold');
  assert.equal(purse(), 599);
  layRecord(env, character, { ...recordOf(env, character), goldPieces: 600 });
  assert.equal((await act({ ...resize, size: 4 })).status, 200);
  assert.equal(purse(), 0);
  assert.equal((await act({ action: 'remove-garden', slot: 'bed1', from: after })).body.error, 'farm-changed');
  const expanded = (await act({ action: 'status' })).body.beds[0];
  assert.equal(expanded.size ?? 4, 4);
  assert.deepEqual(expanded.spots, after.spots);
  assert.equal((await act({ action: 'remove-garden', slot: 'bed1', from: expanded })).status, 200);
  assert.equal(purse(), 0);
  layRecord(env, character, { ...recordOf(env, character), goldPieces: 200 });
  assert.equal((await act({ action: 'place-garden', size: 1, offset: sites[0] })).status, 200);
  const rebuilt = (await act({ action: 'status' })).body;
  const replacement = rebuilt.beds.find((b) => b.id === 'bed1');
  assert.notEqual(replacement.gardenId, gardenId);
  const previous = { gardenId, size: 1, offset: sites[0] };
  assert.equal((await act({ action: 'remove-garden', slot: 'bed1', from: previous })).body.error, 'farm-changed');
  assert.equal((await act({ ...move, from: previous })).body.error, 'farm-changed');
  assert.equal(
    (await act({ action: 'plant', slot: 'bed1', gardenId, plant: 0, revision: 0 })).body.error,
    'farm-changed',
  );
  const fresh = await act({ action: 'status', stamp: rebuilt.stamp });
  assert.equal(fresh.body.unchanged, true);
  assert.equal(fresh.body.picks, undefined);
  const saved = (await act({ action: 'status', stamp: status.stamp })).body.beds;
  assert.equal(saved.find((b) => b.id === 'bed1').spots, undefined);
  assert.deepEqual(saved.find((b) => b.id === 'bed5').offset, fifth.offset);
  assert.equal(purse(), 0);
  layRecord(env, character, { ...recordOf(env, character), items: [item] });
  assert.equal(
    (
      await act({
        action: 'plant',
        slot: 'bed1',
        gardenId: replacement.gardenId,
        plant: 0,
        revision: 0,
        source: 'items',
        index: 0,
        material: 'reagent:nectar',
      })
    ).status,
    200,
  );
  assert.equal((await act({ action: 'remove-garden', slot: 'bed1', from: previous })).body.error, 'farm-changed');
  assert.equal(
    (await act({ action: 'remove-garden', slot: 'bed1', from: { size: 1, offset: sites[0] } })).body.error,
    'farm-changed',
  );
  const planted = (await act({ action: 'status', stamp: rebuilt.stamp })).body;
  const current = planted.beds.find((b) => b.id === 'bed1');
  assert.equal(current.spots[0].material, 'reagent:nectar');
  assert.ok(current.spots[0].ready > planted.now);
});

test('account-wide crop and livestock limits race safely and reopen separately at midnight UTC', async (t) => {
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  const { call, registered, seatHome, env } = await standService({ PROFESSIONS_OPEN: 'on' });
  const owner = await registered('Farmer');
  const mapId = 20320547,
    buildingKey = 6;
  const { character } = await seatHome(owner, {
    mapId,
    buildingKey,
    region: 17,
    price: farmProperty(mapId, buildingKey).price,
  });
  const { seatRealm } = await import('../realmSeat.mjs');
  const otherMap = 334989983;
  const bought = await call(
    '/v1/homes/claim',
    {
      mapId: otherMap,
      buildingKey,
      character,
      realm: realmAt(env, character),
      layout: null,
      region: 17,
      price: farmProperty(otherMap, buildingKey).price,
    },
    owner.secret,
  );
  assert.equal(bought.status, 200);

  const act = (who, body) => call('/v1/homes/farm', { mapId, buildingKey, character: who, ...body }, owner.secret);
  const soil = (await act(character, { action: 'status' })).body.beds.find((b) => b.id === 'crop3');
  now = (Math.floor(soil.ready / DAY_S) + 1) * DAY_S - 1;
  const day = Math.floor(now / DAY_S);
  const insert = env.DB._raw.prepare('INSERT INTO farm_daily_harvests VALUES (?,?,?,499)');
  for (const kind of ['crop', 'livestock']) insert.run(owner.id, kind, day);
  const pick = (who, plant) =>
    act(who, { action: 'pick', slot: 'crop3', plant, method: 'hand', ready: soil.ready, revision: 0 });
  const res = await Promise.all([pick(character, 0), pick(character, 1)]);
  assert.deepEqual(res.map((r) => r.body.error ?? 'picked').sort(), ['farm-crop-limit', 'picked']);
  const denied = res[0].body.error ? 0 : 1;
  assert.equal((await pick(character, denied)).body.error, 'farm-crop-limit');
  const alt = await seatRealm(env, owner.secret, 'Farmhand');
  assert.equal((await pick(alt.id, denied)).body.error, 'farm-crop-limit');
  const otherPick = {
    mapId: otherMap,
    action: 'pick',
    slot: 'crop3',
    plant: 0,
    method: 'hand',
    ready: soil.ready,
    revision: 0,
  };
  assert.equal((await act(alt.id, otherPick)).body.error, 'farm-crop-limit');
  await realmJoinAt(env, owner.secret, character);
  const knife = { group: 'UselessItems2', templateIndex: 603, currentCondition: 3 };
  layRecord(env, character, { ...recordOf(env, character), items: [knife] });
  const skin = (plant) =>
    act(character, { action: 'skin', slot: 'animal-cattle', plant, ready: 0, realm: realmAt(env, character) });
  assert.equal((await skin(0)).body.dailyHarvest.harvests, 500);
  assert.equal((await skin(1)).body.error, 'farm-livestock-limit');
  assert.equal(
    (
      await act(character, {
        mapId: otherMap,
        action: 'skin',
        slot: 'animal-cattle',
        plant: 0,
        ready: 0,
        realm: realmAt(env, character),
      })
    ).body.error,
    'farm-livestock-limit',
  );
  assert.equal(recordOf(env, character).items[0].currentCondition, 2);
  assert.deepEqual((await act(character, { action: 'status' })).body.daily, { day, crop: 500, livestock: 500 });
  await realmJoinAt(env, owner.secret, alt.id);
  now++;
  assert.deepEqual((await act(alt.id, { action: 'status' })).body.daily, { day: day + 1, crop: 0, livestock: 0 });
  assert.equal((await act(alt.id, otherPick)).body.dailyHarvest.harvests, 1);
  assert.equal((await pick(alt.id, denied)).body.dailyHarvest.harvests, 2);
  await realmJoinAt(env, owner.secret, character);
  assert.equal((await skin(1)).body.dailyHarvest.harvests, 1);
});

test('furniture can use a clear field margin but cannot cover plants or extend a discontinued yard', async () => {
  const { createDecorPlacer } = await import('../../src/systems/decor/decorPlacer.js');
  const { farmRects } = await import('../../src/net/farmLaw.js');
  const { call, registered, seatHome, env } = await standService();
  const owner = await registered('Decorator');
  const mapId = 39204823,
    buildingKey = 65792,
    layout = 'beautiful-cities@1+beautiful-villages@1';
  const property = farmProperty(mapId, buildingKey, layout);
  const { character, status } = await seatHome(owner, { mapId, buildingKey, layout, region: 0, price: property.price });
  assert.equal(status, 200);
  const at = (route, body) =>
    call(
      '/v1/homes/decor' + route,
      { mapId, buildingKey, character, realm: realmAt(env, character), yard: true, ...body },
      owner.secret,
    );
  const fields = farmRects(property);
  const make = (x) =>
    createDecorPlacer({ model: 41000 }, { radius: 1, fields }).pieceAt([x, 0, -135], [0, 0, 0], 'table');
  const first = make(-146),
    next = make(-145);
  assert.ok(first && next);
  assert.equal(make(400), null);
  assert.equal((await at('/place', { piece: first })).status, 200);
  assert.deepEqual((await at('', {})).body.pieces[0].pos, first.pos);
  assert.equal((await at('/move', { id: first.id, place: next })).status, 200);
  const list = (await at('', {})).body;
  assert.deepEqual(list.pieces[0].pos, next.pos);
  assert.equal(
    (await at('/batch', { rev: list.rev, txn: 'farm-field-table-0001', put: [first], drop: [] })).status,
    200,
  );
  assert.deepEqual((await at('', {})).body.pieces[0].pos, first.pos);
  assert.equal((await at('/move', { id: first.id, place: { ...first, pos: [400, 0, -3] } })).body.error, 'bad-decor');
  const farm = (body) =>
    call('/v1/homes/farm', { mapId, buildingKey, character, realm: realmAt(env, character), ...body }, owner.secret);
  assert.equal((await farm({ action: 'place-garden', size: 1, offset: [-146, -135] })).body.error, 'bad-garden-site');
  assert.equal((await farm({ action: 'place-garden', offset: [-15, -6], size: 1 })).status, 200);
  const fieldPlant = { ...first, id: 'over-crop', pos: [-143.11, 0, -132.65] };
  assert.equal((await at('/place', { piece: fieldPlant })).body.error, 'bad-garden-site');
  const blocked = { ...first, id: 'blocked', pos: [-15, 0, -6] };
  assert.equal((await at('/place', { piece: blocked })).body.error, 'bad-garden-site');
  assert.equal((await at('/move', { id: first.id, place: blocked })).body.error, 'bad-garden-site');
  const rev = (await at('', {})).body.rev;
  assert.equal(
    (await at('/batch', { txn: 'farm-field-table-0002', rev, put: [blocked], drop: [] })).body.error,
    'bad-garden-site',
  );
  assert.deepEqual((await at('', {})).body.pieces[0].pos, first.pos);

  // A piece bought on an old, larger deed can still be moved from its saved spot.
  const db = env.DB._raw;
  db.prepare("UPDATE home_decor SET place=json_set(place,'$.pos',json('[299,0,-3]')) WHERE id=?").run(first.id);
  db.exec(
    readFileSync(new URL('../../server-account/migrations/0241_existing_farm_decor.sql', import.meta.url), 'utf8'),
  );
  const old = (await at('', {})).body.pieces[0];
  assert.deepEqual(old.pos, [299, 0, -3]);
  assert.equal((await at('/place', { piece: { ...old, id: 'new-table' } })).body.error, 'bad-decor');
  assert.equal((await at('/move', { id: first.id, place: next })).status, 200);
  assert.equal((await at('', {})).body.pieces[0].legacyFarmYard, undefined);
});
