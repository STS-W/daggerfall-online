// Run with ARENA2_PATH set. Only property identifiers, crop records and prices leave the survey.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BlocksFile } from '../src/formats/blocksFile.js';
import { MapsFile } from '../src/formats/mapsFile.js';
import { Arch3dFile } from '../src/formats/arch3dFile.js';
import * as W from '../src/formats/worldData/worldDataReplacement.js';
import { openWorldDataPack } from '../src/formats/worldData/worldDataPack.js';
import { setValue } from '../src/systems/settings/settings.js';
import { homeCandidate, homeFootprintM2 } from '../src/systems/online/onlineHomes.js';
import { makeBuildingKey } from '../src/systems/talk/talkTopics.js';
import { collectMiscFlats } from '../src/world/rmbFlats.js';
import { layoutRmbBlock } from '../src/world/rmbLayout.js';
import { TOWN_CROP_FIELDS } from '../src/world/townStandIns.js';
import { sowField } from '../src/world/flatFields.js';
import { RMB_SIDE } from '../src/world/locationLayout.js';
import { FARM_FIELD_MARGIN, nearestFieldOwner, cropPatches, mergeRanges } from './farmFieldOwnership.mjs';
import { localAabb, transformedAabb } from '../src/render/frustum.js';
import { dfMeshToModel, GLOBAL_SCALE } from '../src/world/meshReader.js';
import { surveyResidentialFields } from './surveyResidentialFields.mjs';
import { surveyYardAnimals } from './surveyYardAnimals.mjs';
import { farmSpecies, LIVESTOCK_PRICE } from '../src/net/farmAnimals.js';
import { homeListedOff } from '../src/net/homeListingLaw.js';
import { homeOnlinePrice } from '../src/net/homeLaw.js';

const bytes = (name) => new Uint8Array(readFileSync(join(process.env.ARENA2_PATH, name)));
const arch = new Arch3dFile();
arch.load(bytes('ARCH3D.BSA'));
const mapsBytes = ['MAPS.BSA', 'CLIMATE.PAK', 'POLITIC.PAK'].map(bytes);
const blockBytes = bytes('BLOCKS.BSA');
const shapes = [],
  shapeIds = new Map();
const profiles = [],
  profileIds = new Map(),
  layouts = {};
const intern = (row) => {
  const key = JSON.stringify(row);
  if (!profileIds.has(key)) {
    profileIds.set(key, profiles.length);
    profiles.push(row);
  }
  return profileIds.get(key);
};
const output = console.log;
console.log = () => {};
for (const vendors of [[], ['beautiful-villages'], ['beautiful-cities'], ['beautiful-villages', 'beautiful-cities']]) {
  W._resetWorldDataReplacement();
  const blocks = new BlocksFile(),
    maps = new MapsFile();
  blocks.load(blockBytes);
  maps.load(...mapsBytes);
  W.bindWorldDataBlocks(blocks);
  W.installWorldDataReplacement();
  setValue('Enhancements', 'AssetInjection', 'True');
  for (const [i, vendor] of vendors.entries()) {
    const pack = JSON.parse(gunzipSync(readFileSync(`vendor/${vendor}/WorldDataPack/${vendor}.pack.json.gz`)));
    W.registerWorldDataPack(openWorldDataPack(pack, { blocks }), () => true, { priority: i + 1 });
  }
  W.quietLocationOverrides(true);
  const cache = new Map();
  const boxes = new Map();
  function footprint(model) {
    if (!boxes.has(model.modelIdNum)) {
      const mesh = arch.getMesh(arch.getRecordIndex(model.modelIdNum));
      boxes.set(model.modelIdNum, localAabb(dfMeshToModel(mesh, () => ({ width: 64, height: 64 })).positions));
    }
    const [l, , t, r, , b] = transformedAabb(boxes.get(model.modelIdNum), model.matrix);
    return [l, t, r, b];
  }
  function buildings(name) {
    if (cache.has(name)) return cache.get(name);
    const df = blocks.getBlockByName(name),
      rmb = df?.rmbBlock;
    if (!rmb) return [];
    const main = name.endsWith('00.RMB') ? 6 : 0,
      models = layoutRmbBlock(df).models;
    const all = collectMiscFlats(df),
      counts = new Map();
    const patches = cropPatches(
      all
        .filter((p) => p.archive === 301)
        .map((p) => {
          const plant = counts.get(p.record) ?? 0;
          counts.set(p.record, plant + 1);
          return { ...p, plant };
        }),
    );
    const livestock = all.map((f) => ({ ...f, species: farmSpecies(f.archive, f.record) })).filter((f) => f.species);
    const rows = [];
    for (const [record, sub] of rmb.subRecords.entries()) {
      const mill = sub.exterior.block3dObjectRecords.some((m) => m.modelIdNum === 41600);
      if (record !== main && !mill) continue;
      if (
        !homeCandidate({ ...rmb.fldHeader.buildingDataList[record], buildingKey: 1 }) ||
        !sub.interior.block3dObjectRecords.length
      )
        continue;
      const model = models.find((m) => m.recordIndex === record && m.modelIdNum !== 41600);
      if (!model) continue;
      const ground = homeFootprintM2(arch.getMesh(arch.getRecordIndex(model.modelIdNum))?.size, GLOBAL_SCALE);
      if (ground)
        rows.push({
          name,
          record,
          mill,
          ground,
          at: model.recordAt,
          box: footprint(model),
          patches: mill ? [] : patches,
          livestock: mill ? [] : livestock,
        });
    }
    cache.set(name, rows);
    return rows;
  }
  const stockIn = surveyYardAnimals(blocks, arch);
  const additionalFields = surveyResidentialFields(blocks, arch, footprint);
  const shapeOf = (bounds) => {
    const key = JSON.stringify(bounds);
    if (!shapeIds.has(key)) {
      shapeIds.set(key, shapes.length);
      shapes.push(bounds);
    }
    return shapeIds.get(key);
  };
  const groups = new Map();
  // BAY-OWN: MAPS.BSA and its replacement packs are the Bay's authored locations.
  for (let r = 0; r < maps.regionCount; r++) {
    const region = maps.getRegion(r);
    for (let l = 0; l < (region?.locationCount ?? 0); l++) {
      const loc = maps.getLocation(r, l),
        ext = loc?.exterior?.exteriorData;
      if (!ext?.blockNames) continue;
      const town = [];
      for (const [i, raw] of ext.blockNames.entries())
        for (const b of stockIn(blocks.checkName(raw))) {
          const { ground, ...stock } = b;
          const base = homeOnlinePrice(ground, ext.width * ext.height);
          const spawns = Object.values(stock.animals).reduce((n, positions) => n + positions.length, 0);
          town.push([
            makeBuildingKey(i % ext.width, Math.floor(i / ext.width), b.record),
            intern({
              ...stock,
              crops: [],
              fields: [],
              sizes: [],
              shape: null,
              base,
              price: Math.min(500_000, base + LIVESTOCK_PRICE * spawns),
            }),
          ]);
        }
      const homes = [],
        fields = [];
      for (let i = 0; i < ext.blockNames.length; i++) {
        const name = blocks.checkName(ext.blockNames[i]);
        if (!/^FARM[AB]A\d\d\.RMB$/.test(name)) continue;
        const x = i % ext.width,
          y = Math.floor(i / ext.width);
        if (/1[0-3]\.RMB$/.test(name)) {
          let fieldBlock = cache.get(name);
          if (!fieldBlock) {
            const block = blocks.getBlockByName(name);
            let start = 0;
            fieldBlock = [];
            for (const model of layoutRmbBlock(block).models) {
              if (model.recordIndex != null) continue;
              const field = TOWN_CROP_FIELDS[model.modelIdNum];
              if (!field) continue;
              const a = model.matrix[12],
                b = model.matrix[14],
                u = field.rangeX / 2 + FARM_FIELD_MARGIN,
                v = field.rangeZ / 2 + FARM_FIELD_MARGIN;
              const count = sowField(field, 504, 0, 0, 0).length;
              fieldBlock.push({ rect: [a - u, b - v, a + u, b + v], start, end: start + count });
              start += count;
            }
            cache.set(name, fieldBlock);
          }
          for (const f of fieldBlock) fields.push({ x, y, ...f });
          continue;
        }
        for (const b of buildings(name)) {
          if (
            homeListedOff(loc.mapTableData.mapId, makeBuildingKey(x, y, b.record), undefined, vendors.join('+') || null)
          )
            continue;
          const shift = (v, i) => v + (i % 2 ? y : x) * RMB_SIDE;
          homes.push({
            ...b,
            x,
            y,
            key: makeBuildingKey(x, y, b.record),
            box: b.box.map(shift),
            bounds: [],
            segments: {},
          });
        }
      }

      const relative = (r, h, x, y) =>
        r.map(
          (v, i) =>
            Math.round(100 * (v + (i % 2 ? (y - h.y) * RMB_SIDE - h.at[2] : (x - h.x) * RMB_SIDE - h.at[0]))) / 100,
        );
      const claim = (h, slot, start, end) => {
        (h.segments[slot] ??= []).push([start, end]);
      };
      for (const home of homes) {
        const local = homes.filter((h) => h.x === home.x && h.y === home.y);
        for (const p of home.patches) {
          const h = nearestFieldOwner(
            p.rect.map((v, i) => v + (i % 2 ? home.y : home.x) * RMB_SIDE),
            local,
          );
          h.bounds.push(relative(p.rect, h, home.x, home.y));
          for (const f of p.group) claim(h, 'crop' + f.record, f.plant, f.plant + 1);
        }
        for (const f of home.livestock)
          home.bounds.push(relative([f.x - 2, f.z - 2, f.x + 2, f.z + 2], home, home.x, home.y));
      }
      for (const f of homes.length ? fields : []) {
        const h = nearestFieldOwner(
          f.rect.map((v, i) => v + (i % 2 ? f.y : f.x) * RMB_SIDE),
          homes,
        );
        h.bounds.push(relative(f.rect, h, f.x, f.y));
        claim(h, 'field' + (f.x * 8 + f.y), f.start, f.end);
      }
      for (const h of homes) {
        if (!h.bounds.length) continue;
        const crops = Object.keys(h.segments)
          .filter((s) => s.startsWith('crop'))
          .map((s) => Number(s.slice(4)))
          .sort((a, b) => a - b);
        const fieldCells = Object.keys(h.segments)
          .filter((s) => s.startsWith('field'))
          .map((s) => Number(s.slice(5)));
        const ranges = {},
          sizes = [];
        for (const slot of [...crops.map((n) => 'crop' + n), ...fieldCells.map((n) => 'field' + n)]) {
          const spans = mergeRanges(h.segments[slot]);
          sizes.push(spans.reduce((n, [a, b]) => n + b - a, 0));
          if (spans.length > 1 || spans[0][0] !== 0) ranges[slot] = spans;
        }
        const soilSpots = sizes.reduce((n, v) => n + v, 0);
        const base = homeOnlinePrice(h.ground, ext.width * ext.height);
        const price = Math.min(500_000, base + 500 * soilSpots + LIVESTOCK_PRICE * h.livestock.length);

        town.push([
          h.key,
          intern({
            block: h.name,
            ...(h.mill ? { mill: true, record: h.record } : {}),
            crops,
            animals: Object.fromEntries(
              Object.entries(Object.groupBy(h.livestock, (f) => f.species)).map(([s, flats]) => [
                s,
                flats.map(({ x, z }) => relative([x, z], h, h.x, h.y)),
              ]),
            ),
            fields: fieldCells,
            sizes,
            ...(Object.keys(ranges).length ? { ranges } : {}),
            shape: shapeOf(h.bounds),
            base,
            price,
          }),
        ]);
      }
      additionalFields(ext, town, {
        profiles,
        shapes,
        shapeOf,
        intern,
        map: loc.mapTableData.mapId >>> 0,
        layout: vendors.join('+') || null,
      });
      if (!town.length) continue;
      const k = JSON.stringify(town);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(loc.mapTableData.mapId >>> 0);
    }
  }
  const name = vendors.slice().sort().join('+') || 'classic';
  layouts[name] = [...groups].map(([k, ids]) => [JSON.parse(k), ids]);
  output(name, groups.size, 'distinct farm layouts');
}
W._resetWorldDataReplacement();
const { loadWorldAtlas, rolledPlacesPastBay } = await import('./atlasMeasure.mjs');
const { tamriel } = await loadWorldAtlas(process.env.ARENA2_PATH, { served: true });
const templates = new Set(layouts.classic.flatMap(([, towns]) => towns));
const provinces = {};
for (const place of rolledPlacesPastBay(tamriel)) {
  if (!place.mapId) continue;
  const id = tamriel.provinceQuestPlaces.standAt(place.px, place.py)?.country?.template;
  if (templates.has(id)) (provinces[id] ??= []).push(place.mapId);
}
console.log = output;
// Identical layouts share the index. Many towns use the very same farm.
for (const name of Object.keys(layouts)) {
  const earlier = Object.keys(layouts).slice(0, Object.keys(layouts).indexOf(name));
  const same = earlier.find((k) => JSON.stringify(layouts[k]) === JSON.stringify(layouts[name]));
  if (same) layouts[name] = same;
}
writeFileSync('src/net/farmProperties.json', JSON.stringify({ profiles, layouts, shapes, provinces }) + '\n');
