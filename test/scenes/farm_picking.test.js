import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmCropKind, farmKinds } from '../../src/scenes/farmCropHost.js';
import { blockCrops, blockLivestock, drawGardenBeds, nearbyCrops } from '../../src/scenes/farmPlots.js';
import { farmTown, farmPlantCount, farmBeds, farmHasSpot, farmRects, inField } from '../../src/net/farmLaw.js';
import { createGatherHost } from '../../src/scenes/gatherHost.js';
import { animalAt, farmSpecies } from '../../src/net/farmAnimals.js';
import { SKINNING_KNIFE } from '../../src/net/professionLaw.js';
import { FT, FORAGING_GROUP } from '../../src/systems/foraging/foragingLaw.js';
import { setForagingHost, createForagingItem } from '../../src/systems/foraging/foragingInstall.js';
import { CLIMATES, LOCATION_TYPES } from '../../src/formats/mapsFile.js';
import { bootDoor, HAS_ARENA2 } from '../arena1Data.mjs';
import { collectBlockFlats } from '../../src/world/rmbFlats.js';
import { layoutLocation } from '../../src/world/locationLayout.js';
import { installTownStandIns } from '../../src/world/townStandIns.js';
const turn = () => new Promise((r) => setImmediate(r));
test('a target is emitted for every garden model, authored crop and satellite field plant', () => {
  const map = 39204823,
    key = 65792,
    town = farmTown(map, 'beautiful-villages@1'),
    profile = town.get(key);
  const cropTargets = new Map(),
    homes = new Map([[key, { mine: true, plants: { bed1: { material: 'food:apple', offset: [8, 2] } } }]]);
  const block = { x: 0, y: 0, blockName: 'FARMBA10.RMB', dfBlock: { rmbBlock: { miscFlatObjectRecords: [] } } };
  const size = farmPlantCount(profile, 'field0');
  assert.ok(size >= 300);
  const add = blockCrops(map, homes, block, town, cropTargets);
  for (let n = 0; n < size; n++)
    add({ archive: 511, record: 22, farmPlant: n }, 4 * (n % 22), 0, 4 * Math.floor(n / 22), n);
  const targets = [...cropTargets.values()].flat();
  assert.equal(targets.length, size);
  assert.equal(new Set(targets.map((t) => t.key)).size, size);
  const close = nearbyCrops({ cropTargets }, [101, 0, 101], [100, 0, 100]);
  assert.ok(close.length > 0 && close.length < 20);
  assert.deepEqual(close.find((n) => n.plant === 0).at(), [100, 0, 100]);
  const garden = new Map(),
    drawn = [];
  drawGardenBeds(
    new Map([[key, { at: [0, 0, 0] }]]),
    homes,
    map,
    () => ({ y: 1 }),
    (a, r) => assert.deepEqual([a, r], [213, 1]),
    garden,
    (...at) => drawn.push(at),
  );
  const seeds = [...garden.values()].flat().sort((a, b) => a.plant - b.plant);
  assert.deepEqual(
    seeds.map((s) => [s.x, s.y, s.z]),
    drawn,
  );
  assert.deepEqual(
    seeds.map((s) => s.plant),
    [0, 1, 2, 3],
  );
  const classic = 20320547,
    t = farmTown(classic),
    index = new Map();
  const original = blockCrops(
    classic,
    new Map(),
    { x: 0, y: 0, blockName: 'FARMAA00.RMB', dfBlock: { rmbBlock: { miscFlatObjectRecords: Array(3) } } },
    t,
    index,
  );
  [3, 4, 3].forEach((record, n) => original({ archive: 301, record }, n, 0, 0, n));
  assert.deepEqual(
    [...index.values()].flat().map((n) => [n.slot, n.plant]),
    [
      ['crop3', 0],
      ['crop4', 0],
      ['crop3', 1],
    ],
  );
});

test('looking at a ripe model uses the gather plaque and actual hand act; basket use, cancel and regrowing targets give nothing', async (t) => {
  const now = 100000;
  let own = true,
    material = 'food:apple',
    revision = 1,
    held = 4999;
  const rank = 50;
  const calls = [],
    said = [],
    awards = [];
  const entity = { stats: { intelligence: 60 }, items: [createForagingItem(FT.Basket), createForagingItem(FT.Sickle)] };
  const previous = setForagingHost({
    world: () => ({
      locationType: LOCATION_TYPES.TownVillage,
      inLocationRect: true,
      ownYard: own,
      climate: CLIMATES.Woodlands,
      hour: 12,
      enemiesNear: false,
      carriedWeight: 0,
      maxEncumbrance: 200,
    }),
  });
  t.after(() => setForagingHost(previous));
  const book = {
    state: { open: true, today: {}, caps: { stores: 5000 } },
    stale: () => false,
    track: () => ({ rank, specs: { 50: 'gardener' } }),
    storesWorkable: () => held,
    pump() {},
    pixel: () => null,
    askPixels: async () => [],
    taken: () => false,
    counting: () => false,
    applyFarmResult: (actor, d) => awards.push(d),
    harvest: () => assert.fail('wild harvest called'),
  };
  const kind = farmCropKind({
    book,
    nearby: () => [{ map: 1, bk: 6, slot: 'bed1', plant: 0, key: 'crop:1:6:bed1:0', lift: 0.35, at: () => [0, 0, 1] }],
    yard: () => (own ? { mapId: 1, bk: 6 } : null),
    home: () => ({ own: true }),
    character: () => 'owner',
    planting: {
      act: async ({ reserve, call }) => {
        assert.ok(reserve());
        return call({ seq: 1 });
      },
    },
    now: () => now,
    version: () => revision,
    request: async (m, k, op) => {
      calls.push(op);
      if (op.action === 'status')
        return {
          ok: true,
          data: { now: 100, beds: [{ id: 'bed1', gardenId: 'new-garden', material, ready: 90, revision }], picks: [] },
        };
      return {
        ok: true,
        data: { qty: 2, material, xp: 1, ready: 259300, track: { profession: 'herbalism', rank } },
      };
    },
  });
  const gather = createGatherHost({
    book,
    kinds: [kind],
    hud: {
      setMeter() {},
      setPrompt() {},
      toast: (x) => said.push(x),
      banner() {},
      setChip() {},
      frame() {},
      dispose() {},
    },
    built: () => new Map(),
    active: () => true,
    nowMs: () => now,
    entity: () => entity,
    eye: () => ({ pos: [0, 0.35, 0], dir: [0, 0, 1] }),
    feet: () => [0, 0, 0],
    view: () => ({ yaw: 0, pitch: 0 }),
    input: () => ({ held: true }),
    keyLabel: () => 'E',
    plaque: () => true,
    lit: () => null,
    pixelTranslation: () => [0, 0, 0],
  });
  t.after(() => gather.dispose());
  gather.tick(0.016);
  await turn();
  gather.tick(0.016);
  assert.equal(gather.marks([0, 0, 0]).length, 1);
  assert.equal(gather.useTool(FT.Basket), 'taken');
  assert.match(said.at(-1), /basket/i);
  const ripe = kind.looseNodesOf({})[0];
  const ctx = { entity, rank: () => rank, specs: (p) => book.track(p).specs };
  assert.match(kind.plan(ripe, ctx).rest, /room for 2 in Stores/);
  assert.equal(kind.plan(ripe, { ...ctx, specs: () => ({ 50: 'botanist' }) }).ready, true);
  held--;
  gather.tick(0.016);
  assert.equal(gather.press(), true);
  assert.equal(gather.cancel(), true);
  assert.equal(calls.filter((c) => c.action === 'pick').length, 0);
  gather.tick(0.016);
  assert.equal(gather.press(), true);
  for (let i = 0; i < 80; i++) gather.tick(0.05);
  await turn();
  const picks = calls.filter((c) => c.action === 'pick');
  assert.equal(picks.length, 1);
  assert.deepEqual(picks[0], {
    action: 'pick',
    slot: 'bed1',
    gardenId: 'new-garden',
    plant: 0,
    method: 'hand',
    revision: 1,
    ready: 90,
    act: { clean: false, bruised: false },
  });
  assert.equal(awards.length, 1);
  assert.equal(awards[0].qty, 2);
  assert.equal(gather.marks([0, 0, 0]).length, 0);
  assert.match(kind.plan(kind.looseNodesOf({})[0], { entity, rank: () => 1 }).rest, /Growing/);
  material = 'p1:19';
  revision++;
  gather.tick(0.016);
  await turn();
  gather.tick(0.016);
  assert.equal(gather.useTool(FT.Sickle), 'started');
  for (let i = 0; i < 100; i++) gather.tick(0.05);
  await turn();
  const last = calls.filter((c) => c.action === 'pick').at(-1);
  assert.deepEqual([last.method, last.revision, last.act], ['sickle', 2, { clean: true, bruised: false }]);
  assert.equal(awards.length, 2);
  own = false;
  assert.match(kind.plan(kind.looseNodesOf({})[0], { entity, rank: () => 1 }).rest, /own yard/);
});

test('an owned sheep uses the hunting trace, wears the knife once, and leaves the gathering targets until respawn', async (t) => {
  const calls = [],
    awards = [];
  const knife = { group: FORAGING_GROUP, templateIndex: SKINNING_KNIFE.templateIndex, currentCondition: 2 };
  const entity = { items: [knife], stats: { intelligence: 60, agility: 60 } };
  const map = 158369138,
    bk = 65536;
  const beds = farmBeds(farmTown(map, 'beautiful-villages').get(bk));
  assert.deepEqual(beds, []);
  let seconds = 100,
    mine = true,
    due = 0;
  const previous = setForagingHost({
    world: () => ({
      locationType: LOCATION_TYPES.TownVillage,
      inLocationRect: true,
      ownYard: mine,
      carriedWeight: 0,
      maxEncumbrance: 100,
    }),
  });
  t.after(() => setForagingHost(previous));
  const kind = farmCropKind({
    livestock: true,
    book: { storesWorkable: () => 0, applyFarmResult: (_actor, d) => awards.push(d) },
    nearby: () => [{ map, bk, slot: 'animal-sheep', species: 'sheep', plant: 0, key: 'sheep' }],
    yard: () => (mine ? { mapId: map, bk } : null),
    home: () => ({ own: mine }),
    character: () => 'farmer',
    version: () => 1,
    now: () => seconds * 1000,
    planting: {
      act: ({ reserve, call }) => {
        assert.equal(typeof reserve(), 'function');
        return call({ seq: 4 });
      },
    },
    request: async (_map, _key, op) => {
      if (op.action === 'status')
        return {
          ok: true,
          data: {
            now: seconds,
            beds,
            picks: due ? [{ slot: 'animal-sheep', plant: 0, ready_at: due }] : [],
          },
        };
      calls.push(op);
      due = seconds + 2 * 86400;
      return { ok: true, data: { ready: due, material: 'hide:boar', qty: 1 } };
    },
  });
  const nodes = () => kind.looseNodesOf({ entity });
  assert.deepEqual(kind.looseNodesOf({ entity: { items: [] } }), []);
  nodes();
  await turn();
  const node = nodes()[0],
    ctx = { entity, rank: () => 1, tool: SKINNING_KNIFE.templateIndex };
  const plan = kind.plan(node, ctx);
  assert.equal(plan.ready, true);
  const started = kind.start(node, plan, ctx);
  assert.equal(typeof started.act.tick, 'function');
  assert.equal(started.heldByUse, true);
  await started.submit({ clean: true });
  assert.equal(calls[0].action, 'skin');
  assert.equal(knife.currentCondition, 1);
  assert.equal(awards[0].material, 'hide:boar');
  assert.deepEqual(nodes(), []);
  seconds = due;
  assert.equal(nodes().length, 1);
  mine = false;
  assert.deepEqual(nodes(), []);
});

test(
  'classic farm and enhanced grange and manor models keep their surveyed IDs across seasons',
  { skip: !HAS_ARENA2 && 'ARENA2_PATH not set' },
  async () => {
    installTownStandIns();
    for (const [name, map, packs, regionIndex = 0] of [
      ['The Shust Farmstead', 20320547, false],
      ['Rlictta Grange', 39204823, true],
      ['Caarcun Manor', 382613, true],
      ['Garin Manor', 68575045, true],
      ['Charken Manor', 117869111, true],
      ['Tulaajsia', 710338930, false, 1],
      ['The Stavt Farmstead', 45462296, false, 47],
      ['The Stavt Farmstead', 45462296, true, 47],
      ['Dermir Manor', 720740492, true, 51],
    ]) {
      const { maps, blocks } = await bootDoor({ packs, arena: false });
      const region = maps.getRegion(regionIndex);
      const loc = maps.getLocation(regionIndex, region.mapNameLookup.get(name));
      assert.equal(loc?.mapTableData?.mapId, map, name);
      const town = farmTown(map, packs ? 'beautiful-cities+beautiful-villages' : null);
      const layout = layoutLocation(loc, maps, blocks, { enhanced: packs });
      const targets = (archive, solid = null) => {
        const index = new Map();
        for (const b of layout.blocks) {
          const add = blockCrops(map, null, b, town, index);
          if (!add) continue;
          for (const [i, flat] of collectBlockFlats(b.dfBlock, archive, { solid }).entries())
            add(flat, b.originX + flat.x, flat.y, b.originZ + flat.z, i);
        }
        return [...index.values()].flat();
      };
      const summer = targets(504);
      assert.deepEqual(targets(505), summer);
      const physical = new Set();
      for (const [key, profile] of town) {
        const b = layout.blocks.find(
          (b) => b.blockName === profile.block && b.x === ((key >> 16) & 255) && b.y === ((key >> 8) & 255),
        );
        const record = profile.record ?? (profile.block.endsWith('00.RMB') ? 6 : 0);
        const frame = b.layout.models.find((model) => model.recordIndex === record).recordAt;
        for (const { id } of farmBeds(profile).filter((b) => b.material)) {
          const nodes = summer.filter((n) => n.bk === key && n.slot === id);
          assert.equal(nodes.length, farmPlantCount(profile, id), name + ' ' + id);
          for (const n of nodes) {
            assert.ok(farmHasSpot(profile, id, n.plant), n.key);
            assert.ok(inField(farmRects(profile), n.x - b.originX - frame[0], n.z - b.originZ - frame[2]), n.key);
            if (name === 'The Stavt Farmstead') {
              const x = n.x - b.originX - frame[0],
                z = n.z - b.originZ - frame[2];
              for (const [dx, dz] of [
                [3, 0],
                [-3, 0],
                [0, 3],
                [0, -3],
              ])
                assert.ok(inField(farmRects(profile), x + dx, z + dz), n.key);
            }
            const physicalSpot = [n.x, n.z, id, n.plant].join('/');
            assert.ok(!physical.has(physicalSpot), 'two owners for ' + physicalSpot);
            physical.add(physicalSpot);
          }
        }
      }
      if (name === 'Dermir Manor') {
        // Eight authored prefabs span four field blocks. The first two are over 170 m from the farmhouse.
        const ownerOf = (n) => {
          if (n.slot === 'field0' || n.slot === 'field8') return 65793;
          if (n.slot === 'field1') return n.plant >= 81 && n.plant < 162 ? 65797 : 65792;
          if (n.slot.startsWith('plot10_')) return 65797;
          return 66048;
        };
        assert.equal(summer.length, 1378);
        assert.equal(new Set(summer.map((n) => n.x + ',' + n.z)).size, summer.length);
        assert.deepEqual([...new Set(summer.map((n) => n.bk))].sort(), [65792, 65793, 65797, 66048]);
        for (const n of summer) assert.equal(n.bk, ownerOf(n), n.key);
        const house = town.get(66048);
        assert.equal(farmHasSpot(house, 'field0', 0), false);
        assert.equal(farmHasSpot(house, 'field2', 483), true);
      }
      if (name === 'Tulaajsia') {
        const authored = layout.blocks
          .flatMap((b) => collectBlockFlats(b.dfBlock, 504))
          .filter((f) => f.archive === 301);
        assert.equal(summer.length, authored.length);
        assert.equal(summer.filter((n) => n.bk === 131585).length, 7);
        assert.equal(town.get(131585).block, 'RESIAM08.RMB');
      }
      if (name === 'The Stavt Farmstead') {
        assert.equal(summer.length, packs ? 444 : 48);
        assert.equal(new Set(summer.map((n) => n.key)).size, summer.length);
      }
      if (name === 'Garin Manor') {
        const split = summer.filter((n) => n.slot === 'field9');
        assert.equal(split.length, 396);
        assert.ok(split.every((n) => n.bk === (n.plant < 198 ? 256 : 65536)));
        let i = 0;
        const clipped = targets(504, () => ++i % 3 === 0).filter((n) => n.slot === 'field9');
        assert.ok(clipped.length > 198 && clipped.length < split.length);
        assert.ok(clipped.every((n) => n.bk === (n.plant < 198 ? 256 : 65536)));
      }
      if (name === 'Caarcun Manor') assert.equal(summer.length, 723);
      if (name === 'Dermir Manor')
        assert.ok(
          summer.some((n) => n.plant === 483),
          'largest field has 484 independently reachable models',
        );
    }
  },
);

test('neighbouring pasture deeds at Wilderwood Rock have disjoint ground', { skip: !HAS_ARENA2 }, async () => {
  const { maps, blocks } = await bootDoor({ packs: true, arena: false });
  const region = maps.getRegion(17);
  const loc = maps.getLocation(17, region.mapNameLookup.get('Wilderwood Rock'));
  const layout = layoutLocation(loc, maps, blocks, { enhanced: true });
  const town = farmTown(loc.mapTableData.mapId, 'beautiful-cities+beautiful-villages');
  const parcels = [65537, 65793].map((key) => {
    const profile = town.get(key);
    const block = layout.blocks.find((b) => b.x === ((key >> 16) & 255) && b.y === ((key >> 8) & 255));
    const frame = block.layout.models.find((model) => model.recordIndex === profile.record).recordAt;
    const x = block.originX + frame[0],
      z = block.originZ + frame[2];
    assert.ok(profile.animals.sheep.length);
    return farmRects(profile)
      .slice(profile.cropBounds)
      .map(([l, t, r, b]) => [x + l, z + t, x + r, z + b]);
  });
  for (const [l, t, r, b] of parcels[0]) {
    for (const [L, T, R, B] of parcels[1]) {
      assert.ok(Math.min(r, R) - Math.max(l, L) <= 0.05 || Math.min(b, B) - Math.max(t, T) <= 0.05);
    }
  }
});

test(
  'Vanpath assigns every pasture sheep to one of the two homes and leaves the pigs across the fence',
  { skip: !HAS_ARENA2 },
  async () => {
    const { maps, blocks } = await bootDoor({ packs: true, arena: false });
    const region = maps.getRegion(32);
    const loc = maps.getLocation(32, region.mapNameLookup.get('Vanpath'));
    const block = layoutLocation(loc, maps, blocks, { enhanced: true }).blocks.find(
      (b) => b.blockName === 'RESIAS04.RMB',
    );
    const frames = block.layout.models.filter((m) => m.recordIndex === 0 || m.recordIndex === 1);
    const map = loc.mapTableData.mapId;
    for (const layout of ['beautiful-villages', 'beautiful-cities+beautiful-villages']) {
      const town = farmTown(map, layout);
      const index = new Map();
      const visit = blockLivestock(map, block, town, index);
      const seen = new Set(),
        sheep = [0, 0];
      let pigs = 0,
        previousSheep;
      for (const f of collectBlockFlats(block.dfBlock, 504)) {
        const target = visit(f, f.x, f.y, f.z);
        const species = farmSpecies(f.archive, f.record);
        if (species === 'pig') {
          pigs++;
          assert.equal(target, null);
        }
        if (species !== 'sheep') continue;
        assert.ok(target);
        assert.ok(!seen.has(target.key));
        seen.add(target.key);
        const profile = town.get(target.bk);
        sheep[profile.record]++;
        const at = frames.find((m) => m.recordIndex === profile.record).recordAt;
        assert.equal(animalAt(profile, {}, target.slot, target.plant), species);
        assert.ok(inField(farmRects(profile), f.x - at[0], f.z - at[2]), target.key);
        const other = town.get(65536 + 1 - profile.record);
        const next = frames.find((m) => m.recordIndex === other.record).recordAt;
        assert.equal(inField(farmRects(other), f.x - next[0], f.z - next[2]), false, 'one deed per sheep');
        if (target.bk === 65536 && target.plant === 0) previousSheep = [Math.round(f.x * 100), Math.round(f.z * 100)];
      }
      assert.deepEqual(sheep, [38, 35]);
      assert.equal(pigs, 2);
      assert.deepEqual(previousSheep, [2045, 6013], 'the same sheep keeps its saved timer');
      for (const [record, z] of [
        [0, 70],
        [1, 30],
      ]) {
        const ours = town.get(65536 + record),
          other = town.get(65536 + 1 - record);
        const at = frames.find((m) => m.recordIndex === record).recordAt;
        const next = frames.find((m) => m.recordIndex !== record).recordAt;
        assert.ok(inField(farmRects(ours), 50 - at[0], z - at[2]), 'open pasture between the home and its sheep');
        assert.equal(
          inField(farmRects(other), 50 - next[0], z - next[2]),
          false,
          'the other deed ends at its part of the pasture',
        );
        assert.equal(inField(farmRects(ours), 98 - at[0], 21 - at[2]), false, 'past the fence');
      }
    }
  },
);

test(
  'the Gold Huntsman Tavern charges for the one pasture pig among its faction-owned animal sprites',
  { skip: !HAS_ARENA2 },
  async () => {
    const { maps, blocks } = await bootDoor({ packs: true, arena: false });
    const loc = maps.getLocation(1, maps.getRegion(1).mapNameLookup.get('The Gold Huntsman Tavern'));
    const map = loc.mapTableData.mapId;
    const block = layoutLocation(loc, maps, blocks, { enhanced: true }).blocks[0];
    const town = farmTown(map, 'beautiful-villages');
    const visit = blockLivestock(map, block, town, new Map());
    let actors = 0,
      stock = 0;
    for (const flat of collectBlockFlats(block.dfBlock, 504)) {
      if (!farmSpecies(flat.archive, flat.record)) continue;
      const animal = visit(flat, flat.x, flat.y, flat.z);
      if (flat.factionID) {
        actors++;
        assert.equal(animal, null);
      } else {
        stock++;
        assert.deepEqual([animal.bk, animal.species], [2, 'pig']);
      }
    }
    assert.deepEqual([actors, stock], [5, 1]);
    const count = [...town.values()]
      .flatMap((p) => Object.values(p.animals))
      .reduce((total, points) => total + points.length, 0);
    assert.equal(count, 1);
    const deed = town.get(2);
    assert.equal(deed.price, deed.base + 200);
  },
);

test('a crop and livestock on the same property share one status read and keep expired harvest timestamps', async () => {
  let time = 100,
    calls = [];
  const entity = {
    items: [{ group: FORAGING_GROUP, templateIndex: SKINNING_KNIFE.templateIndex, currentCondition: 2 }],
  };
  const base = { map: 1, bk: 6, plant: 0 };
  const [crop, stock] = farmKinds({
    book: { storesWorkable: () => 0 },
    home: () => ({ own: true }),
    yard: () => ({ mapId: 1, bk: 6 }),
    nearby: () => [
      { ...base, slot: 'crop8' },
      { ...base, species: 'sheep', slot: 'animal-sheep' },
    ],
    now: () => time * 1000,
    character: () => 'farmer',
    version: () => 1,
    planting: {},
    request: async (_map, _bk, op) => {
      calls.push(op);
      return {
        ok: true,
        data: op.stamp
          ? { now: time, unchanged: true }
          : {
              now: time,
              stamp: 'first',
              beds: [{ id: 'crop8', ready: 0, material: 'p1:8' }],
              picks: [{ slot: 'animal-sheep', plant: 0, ready_at: 90 }],
            },
      };
    },
  });
  const nodes = () => [crop, stock].map((k) => k.looseNodesOf({ entity })[0]);
  nodes();
  await turn();
  assert.equal(nodes()[1].due, 90);
  time += 16;
  nodes();
  await turn();
  assert.equal(nodes()[1].due, 90);
  assert.deepEqual(calls, [{ action: 'status' }, { action: 'status', stamp: 'first' }]);
});
