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
import { makeBuildingKey } from '../src/systems/talk/talkTopics.js';
import { surveyResidentialFields } from './surveyResidentialFields.mjs';
import { surveyYardAnimals } from './surveyYardAnimals.mjs';
import { LIVESTOCK_PRICE } from '../src/net/farmAnimals.js';
import { homeListedOff } from '../src/net/homeListingLaw.js';
import { installTownStandIns } from '../src/world/townStandIns.js';
import { loadWorldAtlas, rolledPlacesPastBay } from './atlasMeasure.mjs';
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
const provinces = {};
const provincialLayouts = {};
const farmTemplates = new Set();
async function collectProvinces() {
  const { tamriel } = await loadWorldAtlas(process.env.ARENA2_PATH, { served: true });
  for (const place of rolledPlacesPastBay(tamriel)) {
    if (!place.mapId) continue;
    const id = tamriel.provinceQuestPlaces.standAt(place.px, place.py)?.country?.template;
    if (id != null) (provinces[id] ??= []).push(place.mapId);
  }
}
await collectProvinces();
let townPacks = false;
installTownStandIns(() => townPacks);
for (const vendors of [[], ['beautiful-villages'], ['beautiful-cities'], ['beautiful-villages', 'beautiful-cities']]) {
  townPacks = vendors.length > 0;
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
  const stockIn = surveyYardAnimals(blocks, arch);
  const assignFields = surveyResidentialFields(blocks, arch, townPacks);
  const shapeOf = (bounds) => {
    const key = JSON.stringify(bounds);
    if (!shapeIds.has(key)) {
      shapeIds.set(key, shapes.length);
      shapes.push(bounds);
    }
    return shapeIds.get(key);
  };
  const layout = vendors.join('+') || null;
  const layoutName = vendors.slice().sort().join('+') || 'classic';
  function surveyTown(ext, map) {
    const town = [];
    for (const [i, raw] of ext.blockNames.entries())
      for (const b of stockIn(blocks.checkName(raw))) {
        const key = makeBuildingKey(i % ext.width, Math.floor(i / ext.width), b.record);
        if (homeListedOff(map, key, undefined, layout)) continue;
        const { ground, bounds, ...stock } = b;
        const base = homeOnlinePrice(ground, ext.width * ext.height);
        const spawns = Object.values(stock.animals).reduce((n, positions) => n + positions.length, 0);
        town.push([
          key,
          intern({
            ...stock,
            crops: [],
            fields: [],
            sizes: [],
            shape: bounds?.length ? shapeOf(bounds) : null,
            base,
            price: Math.min(500_000, base + LIVESTOCK_PRICE * spawns),
          }),
        ]);
      }
    assignFields(ext, town, { profiles, shapes, shapeOf, intern, map, layout });
    return town;
  }
  const groups = new Map(),
    country = new Map();
  const group = (groups, town, map) => {
    const key = JSON.stringify(town);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(map);
  };
  const entries = (groups) => [...groups].map(([k, ids]) => [JSON.parse(k), ids]);
  // BAY-OWN: the Bay supplies both its own towns and original grids used as provincial templates.
  for (let r = 0; r < maps.regionCount; r++) {
    const region = maps.getRegion(r);
    for (let l = 0; l < (region?.locationCount ?? 0); l++) {
      const loc = maps.getLocation(r, l),
        ext = loc?.exterior?.exteriorData;
      if (!ext?.blockNames) continue;
      const map = loc.mapTableData.mapId >>> 0;
      const town = surveyTown(ext, map);
      if (town.length) group(groups, town, map);
      if (!provinces[map]) continue;
      const original = maps.locationReplaced(r, l) ? maps.readClassicLocation(r, l)?.exterior?.exteriorData : ext;
      if (!original?.blockNames) continue;
      const inherited = surveyTown(original, provinces[map][0]);
      if (inherited.length) {
        farmTemplates.add(map);
        group(country, inherited, map);
      }
    }
  }
  layouts[layoutName] = entries(groups);
  provincialLayouts[layoutName] = entries(country);
  output(layoutName, groups.size, 'distinct farm layouts');
}
for (const id of Object.keys(provinces)) if (!farmTemplates.has(Number(id))) delete provinces[id];
console.log = output;
// Identical layouts share the index. Many towns use the very same farm.
for (const name of Object.keys(layouts)) {
  const earlier = Object.keys(layouts).slice(0, Object.keys(layouts).indexOf(name));
  const same = earlier.find((k) => JSON.stringify(layouts[k]) === JSON.stringify(layouts[name]));
  if (same) layouts[name] = same;
}
writeFileSync(
  'src/net/farmProperties.json',
  JSON.stringify({ profiles, layouts, shapes, provinces, provincialLayouts }) + '\n',
);
