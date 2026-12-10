import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmCropKind } from '../../src/scenes/farmCropHost.js';
import { blockCrops, drawGardenBeds, nearbyCrops } from '../../src/scenes/farmPlots.js';
import { farmTown, farmPlantCount, farmBeds } from '../../src/net/farmLaw.js';
import { createGatherHost } from '../../src/scenes/gatherHost.js';
import { FT } from '../../src/systems/foraging/foragingLaw.js';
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
  for (let n = 0; n < size; n++) add({ archive: 511, record: 22 }, 4 * (n % 22), 0, 4 * Math.floor(n / 22), n);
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
    (...a) => drawn.push(a.slice(2)),
    garden,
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
    now: () => now,
    version: () => revision,
    request: async (m, k, op) => {
      calls.push(op);
      if (op.action === 'status')
        return {
          ok: true,
          data: { now: 100, beds: [{ id: 'bed1', material, ready: 90, revision }], picks: [] },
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

test(
  'classic farm and enhanced grange and manor models keep their surveyed IDs across seasons',
  { skip: !HAS_ARENA2 && 'ARENA2_PATH not set' },
  async () => {
    installTownStandIns();
    for (const [name, map, key, packs] of [
      ['The Shust Farmstead', 20320547, 6, false],
      ['Rlictta Grange', 39204823, 65792, true],
      ['Caarcun Manor', 382613, 65792, true],
    ]) {
      const { maps, blocks } = await bootDoor({ packs, arena: false });
      const region = maps.getRegion(0);
      const loc = maps.getLocation(0, region.mapNameLookup.get(name));
      assert.equal(loc?.mapTableData?.mapId, map, name);
      const town = farmTown(map, packs ? 'beautiful-cities+beautiful-villages' : null);
      const profile = town.get(key);
      const layout = layoutLocation(loc, maps, blocks, { enhanced: packs });
      const targets = (archive) => {
        const index = new Map();
        for (const b of layout.blocks) {
          const add = blockCrops(map, null, b, town, index);
          if (!add) continue;
          for (const [i, flat] of collectBlockFlats(b.dfBlock, archive).entries())
            add(flat, b.originX + flat.x, flat.y, b.originZ + flat.z, i);
        }
        return [...index.values()].flat().filter((n) => n.bk === key);
      };
      const summer = targets(504);
      assert.deepEqual(targets(505), summer);
      for (const { id } of farmBeds(profile).filter((b) => b.material)) {
        const ids = summer
          .filter((n) => n.slot === id)
          .map((n) => n.plant)
          .sort((a, b) => a - b);
        assert.deepEqual(
          ids,
          Array.from({ length: farmPlantCount(profile, id) }, (_, i) => i),
          name + ' ' + id,
        );
      }
      if (name === 'Caarcun Manor')
        assert.ok(
          summer.some((n) => n.plant === 483),
          'largest field has 484 independently reachable models',
        );
    }
  },
);
