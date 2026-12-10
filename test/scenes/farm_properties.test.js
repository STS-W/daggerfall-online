import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmTown, farmProperty, farmBeds, farmRects, inField, canPlant } from '../../src/net/farmLaw.js';
import { homeListedPrice, homeGroundPrice } from '../../src/net/homeListingLaw.js';
import { LOCATION_TYPES } from '../../src/formats/mapsFile.js';
import { publicFarmView } from '../../src/net/farmLaw.js';
import { farmDue } from '../../src/scenes/farmVisibility.js';
import { farmReach, nearestFieldOwner, pastureOwner, ISOLATED_FARM_REACH } from '../../tools/farmFieldOwnership.mjs';
import { animalAt } from '../../src/net/farmAnimals.js';
import { blockCrops, blockLivestock, cropPicture, drawGardenBeds } from '../../src/scenes/farmPlots.js';
import { lotOfFrame, yardWhyNot } from '../../src/scenes/homeYards.js';
import { decorYardPlaceOf } from '../../src/net/decorLaw.js';
import directory from '../../src/net/farmDirectory.json' with { type: 'json' };
import survey from '../../src/net/farmProperties.json' with { type: 'json' };

test('every surveyed farmhouse price includes 500 gold per soil spot and 200 per livestock spawn up to 500,000 gold total', () => {
  for (const [id, farm] of survey.profiles.entries()) {
    assert.deepEqual(directory.prices[id], [farm.base, farm.price]);
    const spots = farm.sizes.reduce((total, count) => total + count, 0);
    const animals = Object.values(farm.animals).reduce((total, points) => total + points.length, 0);
    assert.equal(farm.price, Math.min(500_000, farm.base + 500 * spots + 200 * animals), farm.block);
  }
});

test('classic farmhouse, provincial template and ordinary house resolve to the correct yards and prices', () => {
  const map = 20320547,
    key = 6,
    farm = farmProperty(map, key);
  assert.equal(farm.block, 'FARMAA00.RMB');
  assert.equal(farmProperty(directory.provinces[map][0], key), farm);
  assert.equal(farm.price, 118_900); // 83,900 base, 68 spots, five cattle.
  assert.equal(homeListedPrice(map, key, 100), farm.price);
  assert.equal(homeGroundPrice(map, key, farm.price, 1, 1), farm.base);
  assert.equal(homeGroundPrice(map, key, 97_900, 1, 1), farm.base); // The same house bought at its earlier price.
  assert.equal(farmProperty(map, 1), null);
  assert.equal(homeListedPrice(map, 1, 34500), 34500);
  assert.deepEqual(farmBeds(null), []);
  assert.deepEqual(farmBeds(null, { bed7: { offset: [1, 2] } }), [{ id: 'bed7', material: null }]);
  assert.ok(farmBeds(farm).every((b) => canPlant(b.material)));
  const frame = { at: [0, 0, 0], box: [-3, 0, -3, 3, 6, 3] };
  const normal = lotOfFrame(frame),
    fields = [[55, -5, 70, 5]],
    farmLot = lotOfFrame({ ...frame, fields });
  const far = [62, 0, 0];
  assert.ok(yardWhyNot(far, normal, []));
  assert.equal(yardWhyNot(far, farmLot, []), null);
  assert.ok(yardWhyNot([40, 0, 0], farmLot, []));
  assert.ok(yardWhyNot(far, farmLot, [[60, -1, 64, 1]]));
  const place = { pos: far, rot: [0, 0, 0], scale: 1, paid: 0 };
  assert.ok(decorYardPlaceOf(place, fields));
  assert.equal(decorYardPlaceOf(place), null);
  const planted = new Map([
    [key, { mine: true, plants: { crop3: 'p1:19', bed1: { material: 'food:apple', offset: [8, 2] } } }],
  ]);
  const swap = blockCrops(map, planted, { x: 0, y: 0, blockName: farm.block }, farmTown(map));
  assert.deepEqual(swap({ archive: 301, record: 3 }), cropPicture('p1:19'));
  assert.equal(swap({ archive: 301, record: 0 }), null);
  const flats = [];
  drawGardenBeds(new Map([[key, frame]]), planted, map, lotOfFrame, (...flat) => flats.push(flat));
  assert.equal(flats.length, 4);
  assert.deepEqual(flats[0].slice(0, 2), [213, 1]);
  assert.deepEqual(flats[0].slice(2), [7.4, 0, 1.4]);
  assert.ok(farmRects(farm).length);
  const [x, z] = farmRects(farm)[0];
  assert.ok(inField(farmRects(farm), x, z));
});

test('the two outer houses in Grimvale have no deed to the distant root bulb fields', () => {
  for (const layout of ['beautiful-villages', 'beautiful-cities+beautiful-villages']) {
    for (const key of [66060, 66063]) assert.deepEqual(farmProperty(1349624280, key, layout)?.sizes ?? [], []);
  }
});

test('Beautiful Villages attaches the outlying crop blocks to Rlictta Grange and replaces their winter and summer art', () => {
  const town = farmTown(39204823, 'beautiful-villages@1');
  const key = 65792,
    farm = town.get(key);
  assert.equal(farm.block, 'FARMBA07.RMB');
  assert.deepEqual(farm.fields, [0, 8, 1]);
  assert.equal(farm.price, 500_000); // 50 spots at the house and 324 in each of its three fields.
  const homes = new Map([[key, { mine: true, plants: { field0: 'p2:30' } }]]);
  const picture = blockCrops(39204823, homes, { x: 0, y: 0, blockName: 'FARMBA10.RMB' }, town);
  for (const [archive, record] of [
    [301, 2],
    [511, 22],
  ])
    assert.deepEqual(picture({ archive, record, farmPlant: 0 }), cropPicture('p2:30'));
  assert.equal(picture({ archive: 201, record: 2 }), null);
  assert.equal(farmTown(39204823, {}), null);
});

test('crop and livestock batches hide only picked instances and restore them on the deadline', async () => {
  const { tagFarmCenter, registerFarmBatch, refreshFarmSprites } = await import('../../src/scenes/farmVisibility.js');
  const p = [
      [4, 1, 1],
      [6, 1, 1],
      [8, 1, 1],
    ],
    batch = {},
    calls = [];
  for (const [i, c] of p.entries()) tagFarmCenter(c, { bk: 6, slot: i === 2 ? 'animal-sheep' : 'crop3', plant: i });
  registerFarmBatch(batch, p);
  const homes = new Map([[6, { farmRest: { 'crop3:0': 12, 'animal-sheep:2': 14 } }]]);
  const draw = (now) =>
    refreshFarmSprites([batch], homes, now, 1, { moveBillboardBatch: (b, c) => calls.push(c.map((q) => q[1])) });
  draw(10);
  draw(11);
  draw(12);
  draw(13);
  draw(14);
  assert.deepEqual(calls, [
    [-1023, 1, -1023],
    [1, 1, -1023],
    [1, 1, 1],
  ]);
});

test('harvest and regrowth switch the same field and garden instances in the renderer, movement and cover index', async () => {
  const { tagFarmCenter, registerFarmBatch, refreshFarmSprites } = await import('../../src/scenes/farmVisibility.js');
  const { createCoverIndex, coverProxy } = await import('../../src/ai/cover.js');
  const { flatBodies } = await import('../../src/world/propBodies.js');
  const { keepOffBodies } = await import('../../src/player/bodyClamp.js');
  const centres = [
      [0, 0, 0],
      [3, 0, 0],
      [6, 0, 0],
    ],
    size = { w: 2, h: 2 };
  tagFarmCenter(centres[0], { bk: 6, slot: 'field8', plant: 17 });
  tagFarmCenter(centres[1], { bk: 6, slot: 'bed1', plant: 0 });
  const cover = createCoverIndex({ enabled: () => true });
  const index = () => {
    cover.remove('town');
    cover.add('town', [...flatBodies(null, 301, 3, size, centres), ...centres.map((c) => coverProxy(c, size))]);
  };
  index();
  const state = (x) => {
    const pos = [x + 0.1, 0, 0];
    keepOffBodies(
      {
        pos,
        _prevPos: [x + 2, 0, 0],
        height: 1.8,
        collider: {
          cover,
          move: (p, dx) => {
            p[0] += dx;
          },
        },
      },
      0.35,
    );
    return [pos[0] > x + 0.1, Number.isFinite(cover.hit([x, 1, -2], [0, 0, 1], 4))];
  };
  let batch = {};
  registerFarmBatch(batch, centres.slice(0, 2));
  const homes = new Map([[6, { farmRest: { 'field8:17': 20, 'bed1:0': 25 } }]]);
  const draw = (time) =>
    refreshFarmSprites([batch], homes, time, 1, {
      moveBillboardBatch: (b, c) => {
        b.shown = c.map((p) => p[1] === 0);
      },
    });
  for (const [time, shown] of [
    [10, [false, false]],
    [20, [true, false]],
    [25, [true, true]],
  ]) {
    draw(time);
    assert.deepEqual(batch.shown, shown);
    assert.deepEqual(
      centres.map((c) => state(c[0])),
      [...shown, true].map((on) => [on, on]),
    );
    if (time === 10) {
      // A seasonal rebuild files the original feet again while both crops are hidden.
      index();
      batch = {};
      registerFarmBatch(batch, centres.slice(0, 2));
      draw(time);
      assert.deepEqual(batch.shown, shown);
      assert.deepEqual(state(0), [false, false]);
    }
  }
});

test('garden mounds and soil interactions use the selected size and actual terrain height', async () => {
  const { gardenMound } = await import('../../src/scenes/gardenMound.js');
  assert.ok(Math.max(...gardenMound().positions) > 0);
  assert.deepEqual(cropPicture('reagent:nectar'), [254, 12]);
  for (const size of [1, 2, 3, 4]) {
    const mounds = [],
      index = new Map(),
      home = { mine: true, plants: { bed1: { size, offset: [4, 5] } } };
    drawGardenBeds(
      new Map([[6, { at: [0, 0, 0] }]]),
      new Map([[6, home]]),
      42,
      () => ({ y: -2 }),
      () => assert.fail('empty spot'),
      index,
      (...v) => mounds.push(v),
      () => 9,
    );
    assert.equal(mounds.length, size);
    assert.deepEqual(
      [...index.values()]
        .flat()
        .map((n) => [n.x, n.y, n.z])
        .sort(),
      mounds.sort(),
    );
    assert.ok(mounds.every((v) => v[1] === 9));
  }
});

test('a closer mill owns the field, and an equidistant farmhouse wins independently of input order', async () => {
  const { nearestFieldOwner } = await import('../../tools/farmFieldOwnership.mjs');
  const house = { key: 16, mill: false, originX: 0, originZ: 0, rects: [[0, 0, 4, 4]] },
    mill = { key: 1, mill: true, originX: 12, originZ: 0, rects: [[0, 0, 4, 4]] };
  for (const candidates of [
    [house, mill],
    [mill, house],
  ]) {
    assert.equal(nearestFieldOwner([7, 1, 9, 3], candidates), house);
    assert.equal(nearestFieldOwner([9, 1, 11, 3], candidates), mill);
  }
});

test('Surveyed field prices exclude blocked soil and only surviving ordinals offer interactions', async () => {
  const map = 418787688,
    key = 66314;
  const town = farmTown(map, 'beautiful-cities+beautiful-villages');
  const p = town.get(key);
  assert.equal(p.price, 168400);
  const slot = 'field' + p.fields[0];
  assert.equal(
    p.sizes.reduce((a, b) => a + b, 0),
    73,
  );
  const { farmHasSpot } = await import('../../src/net/farmLaw.js');
  const index = new Map();
  const cell = p.fields[0];
  const visit = blockCrops(map, null, { x: Math.floor(cell / 8), y: cell % 8, blockName: 'test' }, town, index);
  for (let i = 0; i < 484; i++) visit({ archive: 301, record: 19, farmPlant: i }, i * 4, 0, 0);
  const nodes = [...index.values()].flat().filter((n) => n.bk === key);
  assert.equal(nodes.length, 73);
  assert.equal(farmHasSpot(p, slot, 164), false);
  assert.ok(nodes.every((n) => farmHasSpot(p, slot, n.plant)));
  const before = nodes.length;
  visit({ archive: 511, record: 22 }, 0, 0, 0, 1);
  assert.equal([...index.values()].flat().filter((n) => n.bk === key).length, before);
});

test('the White Gnome Lodge uses its provincial template grid with Beautiful Villages livestock ownership', () => {
  const keys = (layout) => [...farmTown(817639368, layout).keys()].sort((a, b) => a - b);
  assert.deepEqual(keys(null), [6, 9]);
  for (const layout of ['beautiful-villages@1.4.2', 'beautiful-cities+beautiful-villages'])
    assert.deepEqual(keys(layout), [4, 16777216]);
});

test('farm soil swaps immediately on harvest, reskin and regrowth, leaving sheep and gardens their own visuals', async () => {
  const { refreshFarmPixel, releaseFarmSoil } = await import('../../src/scenes/farmSoil.js');
  const { tagFarmCenter, registerFarmBatch } = await import('../../src/scenes/farmVisibility.js');
  const { FELLED } = await import('../../src/ai/cover.js');
  const pixel = { samples: new Float32Array(129 * 129), models: [], batches: [] };
  const centers = [
    [2, 0, 3],
    [5, 0, 3],
    [8, 0, 3],
  ];
  const slots = ['field0', 'bed1', 'animal-sheep'];
  for (const [i, c] of centers.entries())
    tagFarmCenter(c, {
      bk: 6,
      slot: slots[i],
      plant: 0,
      x: c[0],
      y: c[1],
      z: c[2],
      ...(i === 2 ? { species: 'sheep' } : {}),
    });
  const batch = () => {
    pixel.batches = [{}];
    registerFarmBatch(pixel.batches[0], centers);
  };
  let uploads = 0,
    frees = 0;
  const renderer = {
    createMesh: (m) => {
      uploads++;
      return m;
    },
    destroyMesh: () => {
      frees++;
    },
    moveBillboardBatch() {},
  };
  const rest = { 'field0:0': 30, 'bed1:0': 30, 'animal-sheep:0': 30 };
  const homes = new Map([[6, {}]]);
  batch();
  refreshFarmPixel(pixel, homes, 10, 1, renderer);
  assert.equal(pixel.models.length, 0);
  homes.get(6).farmRest = rest;
  refreshFarmPixel(pixel, homes, 20, 2, renderer);
  assert.equal(pixel.models.length, 1);
  assert.ok(pixel.models[0]._box[0] > 1 && pixel.models[0]._box[3] < 3);
  assert.ok(centers.every((c) => FELLED.has(c)));
  batch();
  refreshFarmPixel(pixel, homes, 29, 3, renderer);
  assert.equal(uploads, 1);
  batch();
  refreshFarmPixel(pixel, homes, 30, 4, renderer);
  assert.equal(pixel.models.length, 0);
  assert.ok(centers.every((c) => !FELLED.has(c)));
  refreshFarmPixel(pixel, homes, 20, 5, renderer);
  releaseFarmSoil(pixel, renderer);
  assert.equal(pixel.models.length, 0);
  assert.equal(uploads, frees);
});

test('fields and animals have the same distance limit measured from the nearest building footprint', () => {
  const box = [-4, -2, 0, 2];
  const house = { key: 1, originX: 0, originZ: 0, box, rects: [box], mill: false };
  for (const limit of [farmReach(LOCATION_TYPES.TownCity), farmReach(LOCATION_TYPES.HomeFarms), ISOLATED_FARM_REACH]) {
    for (const [x, inside] of [
      [limit, true],
      [limit + 0.01, false],
    ]) {
      assert.equal(nearestFieldOwner([x - 1, -1, x + 1, 1], [house], limit) === house, inside);
      assert.equal(pastureOwner(x, 0, [house], [], limit)?.house === house, inside);
    }
  }
});

test('legacy bed deadlines apply to its original plants while replacements keep their own timers', () => {
  const view = publicFarmView(
    JSON.stringify({
      bed1: {
        planted: true,
        ready: 100,
        spots: {
          1: { ready: 50 },
          2: { ready: 200 },
        },
      },
    }),
    JSON.stringify({ 'bed1:3': 150 }),
    75,
  );
  const homes = new Map([[6, view]]);
  assert.deepEqual(
    [0, 1, 2, 3].map((plant) => farmDue(homes, { bk: 6, slot: 'bed1', plant })),
    [100, 50, 200, 150],
  );
});

test('pasture ownership uses the closest reachable footprint and respects intervening boundaries', () => {
  const house = (key, box) => ({ key, box, rects: [box], mill: false });
  const west = house(1, [0, 0, 4, 4]),
    east = house(2, [20, 0, 24, 4]);
  const houses = [west, east],
    eastWall = { owner: east, rect: east.box };
  const owner = (x, z, barriers = []) => pastureOwner(x, z, houses, [eastWall, ...barriers])?.house;
  assert.equal(owner(9, 2), west);
  assert.equal(owner(12, 2), west);
  assert.equal(owner(15, 2), east);
  assert.equal(owner(9, 2, [{ rect: [6, -8, 7, 8] }]), east);
  assert.equal(owner(9, 2, [{ rect: [6, -8, 7, 8] }, { rect: [16, -8, 17, 8] }]), undefined);
  assert.equal(owner(200, 0), undefined);
});

test('an animal across a block boundary keeps its owning deed, sprite position and saved harvest number', () => {
  const profile = {
    animals: { sheep: [[27, 4]] },
    sources: { sheep: [[1, 0, 'PASTURE.RMB', '500,0']] },
    numbers: { sheep: [3] },
  };
  const town = new Map([[1 << 24, profile]]);
  const targets = new Map();
  const visit = blockLivestock(9, { x: 1, y: 0, blockName: 'PASTURE.RMB' }, town, targets);
  const sheep = { archive: 10010, record: 16 };
  assert.equal(visit({ ...sheep, x: 4, z: 0 }, 4, 0, 0), null);
  const n = visit({ ...sheep, x: 5, z: 0 }, 5, 0, 0);
  assert.deepEqual([n.bk, n.slot, n.plant], [1 << 24, 'animal-sheep', 3]);
  assert.equal(animalAt(profile, {}, n.slot, n.plant), 'sheep');
  assert.equal(animalAt(profile, {}, n.slot, 0), null);
  assert.equal(blockLivestock(9, { x: 0, y: 0 }, town, targets), null);
  assert.equal(blockLivestock(9, { x: 1, y: 0, blockName: 'SHOP.RMB' }, town, targets), null);
});

test('each fixed-size garden mound must clear the deed boundary, door approach, pavement and other gardens', async () => {
  const { gardenFitsLot, nearGardenDoor, gardenOnGrid, gardenSoilTile } = await import('../../src/net/gardenGround.js');
  const { gardenParcel, gardenParcelClear } = await import('../../src/net/gardenParcels.js');
  const { gardenRoom, gardenSpots } = await import('../../src/net/farmLaw.js');
  const { farmSiteClear, furnitureClearsFarm } = await import('../../src/net/farmSite.js');
  assert.equal(nearGardenDoor(0, 3, [0, 0, 0, 1, 0.7]), true);
  assert.equal(nearGardenDoor(0, -2, [0, 0, 0, 1, 0.7]), false);
  assert.equal(nearGardenDoor(3, 0, [0, 0, 1, 0, 0.7]), true);
  assert.equal(nearGardenDoor(3, 2, [0, 0, 1, 0, 0.7]), false);
  assert.equal(nearGardenDoor(0, 4.8, [0, 0, 0, 1, 0.7]), true);
  assert.equal(farmSiteClear([1.8, 0], { size: 1 }, null, { stock: [{ species: 'sheep', offset: [0, 0] }] }), false);
  assert.equal(gardenFitsLot([[0, 3]], [-4, -1, 4, 1], Math.PI / 2), true);
  assert.equal(
    gardenFitsLot(
      [
        [0, 3],
        [0, 3.8],
      ],
      [-4, -1, 4, 1],
      Math.PI / 2,
    ),
    false,
  );
  assert.equal(
    gardenOnGrid(6.2, 3, 6.4, (i) => i === 1),
    false,
  );
  assert.equal(
    gardenOnGrid(5.9, 3, 6.4, (i) => i === 1),
    true,
  );
  for (const rec of [0, 3, 46, 47, 55]) assert.equal(gardenSoilTile(rec), false);
  const saved = { bed7: { size: 1, offset: [0, 0] } };
  const square = gardenSpots(4);
  const spacing = square[1][0] - square[0][0];
  assert.equal(spacing, 1.2);
  assert.equal(gardenRoom([spacing - 0.01, 0], Object.values(saved), 1), false);
  assert.equal(gardenRoom([spacing, 0], Object.values(saved), 1), true);
  const rotated = { offset: [-17, 23], size: 4, yaw: 45 };
  const beside = (d) => [rotated.offset[0] + d * Math.SQRT1_2, rotated.offset[1] - d * Math.SQRT1_2];
  assert.equal(gardenRoom(beside(2 * spacing), [rotated], 4, { yaw: 45 }), true);
  assert.equal(gardenRoom(beside(2 * spacing - 0.01), [rotated], 4, { yaw: 45 }), false);
  assert.equal(gardenRoom([1.63, 0], [{ size: 1, scale: 2, offset: [0, 0] }], 1), true);
  assert.equal(gardenRoom([1.62, 0], [{ size: 1, scale: 2, offset: [0, 0] }], 1), false);
  const bench = { model: 41000, rot: [90, 0, 0], pos: [0, 0, 0], scale: 2 };
  assert.equal(farmSiteClear([0, 3], { size: 1 }, null, {}, [bench]), false);
  assert.equal(furnitureClearsFarm(bench, null, { bed5: { size: 1, offset: [0, 3] } }), false);
  assert.equal(farmSiteClear([0, 4], { size: 1 }, null, {}, [bench]), true);
  const classic = await gardenParcel(20320547, 6);
  assert.ok(gardenParcelClear(classic, [-14, -8], { size: 4 }));
  assert.equal(gardenParcelClear(classic, [-15, -13.5], { size: 1 }), false);
  assert.equal(gardenParcelClear(classic, [-15, -7], { size: 1 }), false);
  const provincial = await gardenParcel(directory.provinces[20320547][0], 6);
  assert.ok(gardenParcelClear(provincial, [-14, -8], { size: 4 }));
  const village = await gardenParcel(39204823, 65792, 'beautiful-villages@1.4.2');
  assert.ok(gardenParcelClear(village, [-15, -6], { size: 4 }));
  // At the west wall of the Beautiful Villages house the mound centre is 0.77 m from the wall.
  assert.equal(gardenParcelClear(village, [-12.07, -6.3], { size: 1 }), true);
  assert.equal(gardenParcelClear(village, [-12.06, -6.3], { size: 1 }), false);
  assert.equal(gardenParcelClear(village, [-11.3, -6.3], { size: 1 }), false);
  assert.equal(gardenParcelClear(village, [-146, -135], { size: 1 }), false);
});

test('muting a farm restores its built-in crops and livestock even during regrowth', async (t) => {
  const { setHomeMuted } = await import('../../src/systems/online/homeMute.js');
  const map = 158369138;
  const row = { buildingKey: 6, owner: 'Farmer', farmRest: { 'crop8:0': 200, 'animal-sheep:1': 100 } };
  const homes = new Map([[6, row]]);
  const { tagFarmCenter, registerFarmBatch, refreshFarmSprites } = await import('../../src/scenes/farmVisibility.js');
  const nodes = [
    { map, bk: 6, slot: 'crop8', plant: 0 },
    { map, bk: 6, slot: 'animal-sheep', plant: 1 },
  ];
  const centers = [
      [1, 0, 1],
      [3, 0, 1],
    ],
    batch = {};
  centers.forEach((c, i) => tagFarmCenter(c, nodes[i]));
  registerFarmBatch(batch, centers);
  const draw = (version) => {
    let shown;
    refreshFarmSprites([batch], homes, 10, version, {
      moveBillboardBatch: (_, positions) => {
        shown = positions.map((p) => p[1] === 0);
      },
    });
    return shown;
  };
  assert.deepEqual(draw(1), [false, false]);
  setHomeMuted(map, row, true);
  t.after(() => setHomeMuted(map, row, false));
  assert.deepEqual(draw(2), [true, true]);
  assert.equal(farmDue(homes, nodes[1]), 0);
  setHomeMuted(map, row, false);
  assert.deepEqual(draw(3), [false, false]);
  assert.equal(farmDue(homes, nodes[1]), 100);
});

test('the entire livestock footprint must fit on the deed, including a seam between yard and pasture', async () => {
  const { farmSiteClear } = await import('../../src/net/farmSite.js');
  const stock = { species: 'chicken' };
  const profile = { shape: farmProperty(158369138, 65536, 'beautiful-villages').shape };
  const [left, top, , bottom] = farmRects(profile).reduce((edge, r) => (r[0] < edge[0] ? r : edge));
  const z = (top + bottom) / 2;
  const site = [left - 0.1, z];
  const lot = (right) => ({ bounds: [left - 1, z - 1, right, z + 1] });
  assert.equal(farmSiteClear(site, stock, profile, {}, [], lot(left)), true);
  // Each corner still fits on a side of the gap.
  assert.equal(farmSiteClear(site, stock, profile, {}, [], lot(left - 0.05)), false);
  const rotated = { bounds: [-1, -3, 1, 3], turn: Math.PI / 2 };
  assert.equal(farmSiteClear([2, 0], stock, null, {}, [], rotated), true);
  assert.equal(farmSiteClear([0, 2], stock, null, {}, [], rotated), false);
});
