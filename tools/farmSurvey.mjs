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
import { GLOBAL_SCALE } from '../src/world/meshReader.js';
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
  function building(name) {
    if (cache.has(name)) return cache.get(name);
    const rmb = blocks.getBlockByName(name)?.rmbBlock;
    const record = name.endsWith('00.RMB') ? 6 : 0;
    const sub = rmb?.subRecords[record],
      bd = rmb?.fldHeader.buildingDataList[record];
    const id = sub?.exterior.block3dObjectRecords[0]?.modelIdNum;
    let result = null;
    if (sub?.interior.block3dObjectRecords.length && homeCandidate({ ...bd, buildingKey: 1 })) {
      const ground = homeFootprintM2(arch.getMesh(arch.getRecordIndex(id))?.size, GLOBAL_SCALE);
      const crops = [
        ...new Set(rmb.miscFlatObjectRecords.filter((f) => f.textureArchive === 301).map((f) => f.textureRecord)),
      ].sort((a, b) => a - b);
      if (ground && crops.length) {
        const flats = collectMiscFlats({ rmbBlock: rmb }).filter((f) => f.archive === 301);
        const at = layoutRmbBlock({ name, rmbBlock: rmb }).models.find((m) => m.recordIndex === record).recordAt;
        const xs = flats.map((f) => f.x),
          zs = flats.map((f) => f.z);
        result = {
          record,
          ground,
          crops,
          sizes: crops.map((record) => flats.filter((f) => f.record === record).length),
          at,
          rect: [Math.min(...xs) - 1, Math.min(...zs) - 1, Math.max(...xs) + 1, Math.max(...zs) + 1],
        };
      }
    }
    cache.set(name, result);
    return result;
  }
  const groups = new Map();
  // BAY-OWN: MAPS.BSA and its replacement packs are the Bay's authored locations.
  for (let r = 0; r < maps.regionCount; r++) {
    const region = maps.getRegion(r);
    for (let l = 0; l < (region?.locationCount ?? 0); l++) {
      const loc = maps.getLocation(r, l),
        ext = loc?.exterior?.exteriorData;
      if (!ext?.blockNames?.some((n) => n.startsWith('FARM'))) continue;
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
            const rects = layoutRmbBlock(block).models.flatMap((m) => {
              const field = TOWN_CROP_FIELDS[m.modelIdNum];
              if (!field) return [];
              const a = m.matrix[12],
                b = m.matrix[14],
                u = field.rangeX / 2 + 1,
                v = field.rangeZ / 2 + 1;
              return [[a - u, b - v, a + u, b + v]];
            });
            const size = block.rmbBlock.misc3dObjectRecords.reduce((sum, obj) => {
              const spec = TOWN_CROP_FIELDS[obj.modelIdNum];
              return sum + (spec ? sowField(spec, 504, 0, 0, 0).length : 0);
            }, 0);
            fieldBlock = { rects, size };
            cache.set(name, fieldBlock);
          }
          if (fieldBlock.size) fields.push({ x, y, ...fieldBlock });
          continue;
        }
        const b = building(name);
        if (b) homes.push({ ...b, name, x, y, key: makeBuildingKey(x, y, b.record), fields: [] });
      }
      if (!homes.length) continue;
      for (const f of fields) {
        const distance = (h) => (h.x - f.x) ** 2 + (h.y - f.y) ** 2;
        const nearest = homes.reduce((a, b) =>
          distance(a) < distance(b) || (distance(a) === distance(b) && a.key < b.key) ? a : b,
        );
        nearest.fields.push(f);
      }
      const town = homes.map((h) => {
        const base = homeOnlinePrice(h.ground, ext.width * ext.height);
        const sizes = [...h.sizes, ...h.fields.map((f) => f.size)];
        const soilSpots = sizes.reduce((total, count) => total + count, 0);
        const price = Math.min(500_000, base + 500 * soilSpots);
        const relative = (rect, dx, dz) =>
          rect.map((v, i) => Math.round(100 * (v + (i % 2 ? dz - h.at[2] : dx - h.at[0]))) / 100);
        const bounds = [
          relative(h.rect, 0, 0),
          ...h.fields.flatMap((f) => f.rects.map((r) => relative(r, (f.x - h.x) * RMB_SIDE, (f.y - h.y) * RMB_SIDE))),
        ];
        const shapeKey = JSON.stringify(bounds);
        if (!shapeIds.has(shapeKey)) {
          shapeIds.set(shapeKey, shapes.length);
          shapes.push(bounds);
        }
        return [
          h.key,
          intern({
            block: h.name,
            crops: h.crops,
            sizes,
            fields: h.fields.map((f) => f.x * 8 + f.y),
            shape: shapeIds.get(shapeKey),
            base,
            price,
          }),
        ];
      });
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
