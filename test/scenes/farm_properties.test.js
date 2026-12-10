import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmTown, farmProperty, farmBeds, farmRects, inField, canPlant } from '../../src/net/farmLaw.js';
import { homeListedPrice, homeGroundPrice } from '../../src/net/homeListingLaw.js';
import { blockCrops, cropPicture, drawGardenBeds } from '../../src/scenes/farmPlots.js';
import { lotOfFrame, yardWhyNot } from '../../src/scenes/homeYards.js';
import { decorYardPlaceOf } from '../../src/net/decorLaw.js';
import survey from '../../src/net/farmProperties.json' with { type: 'json' };

test('every surveyed farmhouse price includes 500 gold per harvestable spot up to 500,000 gold total', () => {
  for (const farm of survey.profiles) {
    const spots = farm.sizes.reduce((total, count) => total + count, 0);
    assert.equal(farm.price, Math.min(500_000, farm.base + 500 * spots), farm.block);
  }
});

test('classic farmhouse, provincial template and ordinary house resolve to the correct yards and prices', () => {
  const map = 20320547,
    key = 6,
    farm = farmProperty(map, key);
  assert.equal(farm.block, 'FARMAA00.RMB');
  assert.equal(farmProperty(survey.provinces[map][0], key), farm);
  assert.equal(farm.price, 117_900); // 83,900 base and 68 spots.
  assert.equal(homeListedPrice(map, key, 100), farm.price);
  assert.equal(homeGroundPrice(map, key, farm.price, 1, 1), farm.base);
  assert.equal(homeGroundPrice(map, key, 97_900, 1, 1), farm.base); // The same house bought at its earlier price.
  assert.equal(farmProperty(map, 1), null);
  assert.equal(homeListedPrice(map, 1, 34500), 34500);
  assert.equal(farmBeds(null).length, 4);
  assert.ok(
    farmBeds(farm)
      .slice(4)
      .every((b) => canPlant(b.material)),
  );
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
    assert.deepEqual(picture({ archive, record }), cropPicture('p2:30'));
  assert.equal(picture({ archive: 201, record: 2 }), null);
  assert.equal(farmTown(39204823, {}), null);
});
