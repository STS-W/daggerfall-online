import { test } from 'node:test';
import { BAG_TEMPLATE } from '../../src/net/bagLaw.js';
import assert from 'node:assert/strict';
import { farmTown, publicPlants } from '../../src/net/farmLaw.js';
import { plantingItems, takePlantingItem } from '../../src/net/farmItems.js';
import { cropPicture, blockCrops, drawGardenBeds, plantSignature } from '../../src/scenes/farmPlots.js';
import { HERB_TABLES } from '../../src/net/nodeLaw.js';
import { PLANT_GROUP_TEMPLATES } from '../../src/net/professionLaw.js';
import { herbKind } from '../../src/scenes/herbHost.js';
import { farmCropKind } from '../../src/scenes/farmCropHost.js';

const rose = { group: 'PlantIngredients1', templateIndex: 19, stackCount: 2 };
const orange = { group: 'UselessItems2', templateIndex: 1609 };

test('only eligible carried stacks can be offered and a declined placement restores its exact stack', () => {
  const pack = {
    items: [
      { ...rose },
      { ...rose, locked: true },
      { ...rose, questItem: true },
      { ...rose, equipSlot: 0 },
      { ...rose, customEnchantments: ['magic'] },
      { ...orange, foodStage: 1 },
      { ...orange, templateIndex: 1605 },
      { group: 'UselessItems2', templateIndex: BAG_TEMPLATE },
    ],
    bagItems: [{ ...orange }],
    wagonItems: [{ ...orange }],
  };
  const choices = plantingItems(pack);
  const bagLeftBehind = { ...pack, items: [] };
  assert.deepEqual(plantingItems(bagLeftBehind), []);
  assert.equal(takePlantingItem(bagLeftBehind, choices[1]), null);
  assert.deepEqual(
    choices.map((c) => [c.source, c.index, c.material, c.qty]),
    [
      ['items', 0, 'p1:19', 2],
      ['bagItems', 0, 'food:orange', 1],
    ],
  );
  for (const c of choices) {
    const undo = takePlantingItem(pack, c);
    assert.ok(undo);
    assert.ok(!pack[c.source].includes(c.item) || c.item.stackCount === c.qty - 1);
    undo();
    assert.equal(pack[c.source][c.index], c.item);
  }
  assert.equal(takePlantingItem(pack, { source: 'wagonItems', index: 0, material: 'food:orange' }), null);
});

test('replacing one model preserves its neighbors in a legacy bed, a field and a newly prepared garden', () => {
  const map = 20320547,
    key = 6,
    town = farmTown(map);
  const plants = publicPlants({
    crop3: { planted: true, material: 'p1:9', spots: { 1: { material: 'food:apple' } } },
    bed1: { offset: [8, 2], spots: { 2: { material: 'food:orange' } } },
  });
  const home = { mine: true, plants },
    homes = new Map([[key, home]]);
  const pick = blockCrops(
    map,
    homes,
    { x: 0, y: 0, blockName: town.get(key).block, dfBlock: { rmbBlock: { miscFlatObjectRecords: Array(3) } } },
    town,
  );
  assert.deepEqual(
    [0, 1, 2].map((n) => pick({ archive: 301, record: 3 }, n, 0, 0, n)),
    ['p1:9', 'food:apple', 'p1:9'].map(cropPicture),
  );
  const garden = [];
  drawGardenBeds(
    new Map([[key, { at: [0, 0, 0] }]]),
    homes,
    map,
    () => ({ y: 0 }),
    (a, r) => garden.push([a, r]),
  );
  assert.deepEqual(garden, [cropPicture('food:orange')]);
  const fieldTown = farmTown(39204823, 'beautiful-villages@1');
  const field = blockCrops(
    39204823,
    new Map([[65792, { mine: true, plants: { field0: { spots: { 32: 'p1:19' } } } }]]),
    { x: 0, y: 0, blockName: 'FARMBA10.RMB', dfBlock: { rmbBlock: { miscFlatObjectRecords: [] } } },
    fieldTown,
  );
  assert.deepEqual(field({ archive: 511, record: 22, farmPlant: 32 }, 0, 0, 0), cropPicture('p1:19'));
  assert.equal(field({ archive: 511, record: 22, farmPlant: 31 }, 0, 0, 0), null);
});

test('each plantable herb uses its wild patch sprite, including herbs gathered in both regions', () => {
  const wild = herbKind({ book: {} });
  const templates = new Set(Object.values(HERB_TABLES).flat(2));
  for (const [group, ids] of Object.entries(PLANT_GROUP_TEMPLATES)) {
    for (const herb of ids) {
      assert.ok(templates.has(herb));
      const [picture] = wild.flatsOf({ herb, slot: 0, local: [0, 0, 0] });
      assert.deepEqual(cropPicture(group + ':' + herb), [picture.archive, picture.record]);
    }
  }
  assert.deepEqual(cropPicture('reagent:nectar'), cropPicture('p1:11'));
  assert.deepEqual(['food:apple', 'food:orange', 'food:mushroom'].map(cropPicture), [
    [213, 1],
    [213, 0],
    [504, 23],
  ]);
});

test('harvesting retains authored field art through regrowth until that individual spot is replanted', () => {
  const map = 39204823,
    key = 65792,
    town = farmTown(map, 'beautiful-villages@1');
  const home = { mine: true },
    homes = new Map([[key, home]]);
  const original = plantSignature(homes, map);
  const model = (archive, record, farmPlant) =>
    blockCrops(
      map,
      homes,
      { x: 0, y: 0, blockName: 'FARMBA10.RMB' },
      town,
      new Map(),
    )({ archive, record, farmPlant }, 0, 0, 0);
  const summer = [301, 2],
    winter = [511, 22];
  for (const rest of [undefined, { 'field0:0': 300 }, {}]) {
    home.farmRest = rest;
    assert.equal(plantSignature(homes, map), original);
    for (const [a, r] of [summer, winter]) assert.equal(model(a, r, 0), null);
  }
  home.plants = { field0: { spots: { 0: 'p1:19' } } };
  for (const [a, r] of [summer, winter]) {
    assert.deepEqual(model(a, r, 0), cropPicture('p1:19'));
    assert.equal(model(a, r, 1), null);
  }
});

test('the soil interaction opens its own spot and rechecks the carried item, player and yard before planting', async () => {
  const entity = { items: [{ ...rose }] },
    ops = [],
    applied = [];
  let owner = true,
    ui,
    accept = false,
    actor = 'farmer';
  const kind = farmCropKind({
    book: { applyFarmResult: (...v) => applied.push(v), storesWorkable: () => 0 },
    character: () => actor,
    nearby: () => [0, 1].map((plant) => ({ map: 10, bk: 6, slot: 'bed1', plant, key: 'bed1:' + plant })),
    home: () => ({ own: owner }),
    yard: () => (owner ? { mapId: 10, bk: 6 } : null),
    version: () => 0,
    now: () => 100000,
    request: async (map, bk, op) => {
      if (op.action === 'status')
        return {
          ok: true,
          data: {
            now: 100,
            beds: [
              {
                id: 'bed1',
                gardenId: 'new-garden',
                material: null,
                ready: 0,
                revision: 0,
                spots: { 1: { material: 'food:orange', revision: 2, ready: 300 } },
              },
            ],
            picks: [],
          },
        };
      ops.push(op);
      return accept ? { ok: true, data: { realm: { seq: 2 } } } : { ok: false, error: 'farm-changed' };
    },
    planting: {
      open: (o) => {
        ui = o;
      },
      act: async (opts) => {
        const back = opts.reserve();
        assert.equal(entity.items[0].stackCount, 1);
        const r = await opts.call({ seq: 1 });
        if (!r.ok) back();
        return r;
      },
    },
  });
  kind.looseNodesOf({});
  await new Promise((r) => setImmediate(r));
  const [empty, occupied] = kind.looseNodesOf({});
  const rows = (n) => kind.rows(n, { entity, rank: () => 0 });
  assert.deepEqual(
    rows(empty).map((r) => r.id),
    ['plant'],
  );
  assert.deepEqual(
    rows(occupied).map((r) => r.id),
    ['pick', 'plant'],
  );
  rows(occupied)[1].open();
  assert.equal(ui.current, 'food:orange');
  const choice = plantingItems(ui.pack())[0];
  owner = false;
  assert.equal((await ui.place(choice)).error, 'farm-changed');
  owner = true;
  actor = 'other';
  assert.equal((await ui.place(choice)).error, 'farm-changed');
  actor = 'farmer';
  assert.equal((await ui.place({ ...choice, item: { ...rose } })).error, 'farm-item-gone');
  assert.equal(ops.length, 0);
  assert.equal((await ui.place(choice)).ok, false);
  assert.equal(entity.items[0].stackCount, 2);
  accept = true;
  assert.equal((await ui.place(choice)).ok, true);
  assert.deepEqual(ops.at(-1), {
    action: 'plant',
    slot: 'bed1',
    gardenId: 'new-garden',
    plant: 1,
    revision: 2,
    source: 'items',
    index: 0,
    material: 'p1:19',
    realm: { seq: 1 },
  });
  assert.equal(entity.items[0].stackCount, 1);
  assert.equal(applied.length, 1);
});
