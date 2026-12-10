// ARENA2_PATH=/path/to/arena2 node tools/gardenSurvey.mjs
// Store each reusable block once. A deed identifies a town grid, a block and a building record.
import { packGardenSurvey } from './gardenSurveyPack.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { loadWorldAtlas, rolledPlacesPastBay, TOWN_PACKS } from './atlasMeasure.mjs';
import { Arch3dFile } from '../src/formats/arch3dFile.js';
import { MapsFile } from '../src/formats/mapsFile.js';
import { BlocksFile } from '../src/formats/blocksFile.js';
import * as W from '../src/formats/worldData/worldDataReplacement.js';
import { openWorldDataPack } from '../src/formats/worldData/worldDataPack.js';
import { setValue } from '../src/systems/settings/settings.js';
import { localAabb, transformedAabb } from '../src/render/frustum.js';
import { layoutRmbBlock } from '../src/world/rmbLayout.js';
import { classicModelIdOf, customModelFor } from '../src/world/customModels.js';
import { dfMeshToModel } from '../src/world/meshReader.js';
import { installTownStandIns, TOWN_CROP_FIELDS } from '../src/world/townStandIns.js';
import { modelFootRects, footRectsAt, lotOfFrame } from '../src/scenes/homeYards.js';
import { doorCornersOf, doorNormalOf } from '../src/scenes/hallBanners.js';
import { gardenDoor, gardenSoilTile } from '../src/net/gardenGround.js';
import { collectBlockFlats } from '../src/world/rmbFlats.js';
import { isFabricDoorId } from '../src/world/imperialFabricBuildings.js';
import { imperialBlockOf } from '../src/world/imperialBlocks.js';
import { homeCandidate } from '../src/systems/online/onlineHomes.js';
import { isHouseSign } from '../src/world/houseSigns.js';

const path = process.env.ARENA2_PATH;
const bytes = (name) => new Uint8Array(readFileSync(join(path, name)));
const arch = new Arch3dFile();
arch.load(bytes('ARCH3D.BSA'));
const mapsBytes = ['MAPS.BSA', 'CLIMATE.PAK', 'POLITIC.PAK'].map(bytes),
  blockBytes = bytes('BLOCKS.BSA');
const round = (n) => Math.round(n * 1000) / 1000;
function dictionary() {
  const rows = [],
    ids = new Map();
  return {
    rows,
    id(row) {
      const key = JSON.stringify(row);
      if (!ids.has(key)) ids.set(key, rows.push(row) - 1);
      return ids.get(key);
    },
  };
}
const data = dictionary(),
  grids = dictionary(),
  layouts = {},
  templates = {};
const rawMesh = new Map();
function classicModel(id) {
  if (!rawMesh.has(id)) {
    const i = arch.getRecordIndex(id);
    rawMesh.set(id, i < 0 ? null : dfMeshToModel(arch.getMesh(i), () => ({ width: 64, height: 64 })));
  }
  return rawMesh.get(id);
}
let enhanced = false;
const output = console.log;
console.log = () => {};
installTownStandIns(() => enhanced);
const country = {};
function reader(blocks) {
  const cache = new Map(),
    measures = new Map();
  function measure(id) {
    if (!measures.has(id)) {
      const mesh = customModelFor(id, { classicModel }) ?? classicModel(classicModelIdOf(id));
      measures.set(
        id,
        mesh?.positions?.length
          ? { box: localAabb(mesh.positions), doors: mesh.doors, foot: modelFootRects(mesh.positions, mesh.indices) }
          : null,
      );
    }
    return measures.get(id);
  }
  function block(name) {
    if (cache.has(name)) return cache.get(name);
    // Imperial City's rotated gardens are defined by its fabric, once per door.
    if (imperialBlockOf(name)) {
      const id = data.id({ imperial: name });
      cache.set(name, id);
      return id;
    }
    const df = blocks.getBlockByName(name);
    if (!df?.rmbBlock) {
      cache.set(name, -1);
      return -1;
    }
    const { models, groundTiles } = layoutRmbBlock(df, { enhanced });
    const homes = {},
      solids = [],
      doors = [],
      frames = new Map();
    for (const m of models) {
      if ((m.enhancedOnly && !enhanced) || TOWN_CROP_FIELDS[m.modelIdNum]) continue;
      if (isHouseSign(m, { dfBlock: df, layout: { models } }, (id) => measure(id)?.doors)) continue;
      const measured = measure(m.modelIdNum);
      if (!measured) continue;
      const box = transformedAabb(measured.box, m.matrix);
      if (box[1] < 2 && box[4] > -1) for (const r of footRectsAt(measured.foot, m.matrix)) solids.push(r.map(round));
      for (const d of measured.doors ?? []) {
        const corridor = gardenDoor(doorCornersOf(d, m.matrix), doorNormalOf(d, m.matrix));
        if (corridor) doors.push(corridor.map(round));
      }
      if (m.recordIndex == null || !m.recordAt) continue;
      const bd = df.rmbBlock.fldHeader.buildingDataList[m.recordIndex];
      if (!homeCandidate({ ...bd, buildingKey: 1 })) continue;
      const frame = frames.get(m.recordIndex);
      if (!frame)
        frames.set(m.recordIndex, {
          at: m.recordAt,
          box,
          block: name,
          record: m.recordIndex,
          terraced: isFabricDoorId(m.modelIdNum),
        });
      else
        for (let j = 0; j < 3; j++) {
          frame.box[j] = Math.min(frame.box[j], box[j]);
          frame.box[j + 3] = Math.max(frame.box[j + 3], box[j + 3]);
        }
    }
    for (const [record, frame] of frames) {
      const lot = lotOfFrame(frame);
      if (lot) homes[record] = [frame.at[0], frame.at[2], ...lot.lot, lot.turn ?? 0].map(round);
    }
    // A marker tile takes the rendered terrain. The client also checks painted roads and procedural street meshes.
    const hard = groundTiles.map((row) =>
      row.reduce((mask, t, i) => (gardenSoilTile(t.record) ? mask : mask | (1 << i)), 0),
    );
    for (const f of collectBlockFlats(df, 0)) {
      if (f.editor || f.factionID || f.archive === 210 || f.archive === 199) continue;
      solids.push([f.x - 0.25, f.z - 0.25, f.x + 0.25, f.z + 0.25].map(round));
    }
    const id = data.id({ homes, solids, doors, hard });
    cache.set(name, id);
    return id;
  }
  return block;
}
const variants = {},
  names = new Map();
for (const vendors of [[], [TOWN_PACKS[0]], [TOWN_PACKS[1]], TOWN_PACKS]) {
  enhanced = vendors.length > 0;
  W._resetWorldDataReplacement();
  const blocks = new BlocksFile(),
    maps = new MapsFile();
  blocks.load(blockBytes);
  maps.load(...mapsBytes);
  W.bindWorldDataBlocks(blocks);
  W.installWorldDataReplacement();
  setValue('Enhancements', 'AssetInjection', 'True');
  for (const [name, priority] of vendors) {
    const pack = JSON.parse(gunzipSync(readFileSync('vendor/' + name + '/WorldDataPack/' + name + '.pack.json.gz')));
    W.registerWorldDataPack(openWorldDataPack(pack, { blocks }), () => true, { priority });
  }
  W.quietLocationOverrides(true);
  const layout =
      vendors
        .map(([n]) => n)
        .sort()
        .join('+') || 'classic',
    read = reader(blocks);
  const towns = (layouts[layout] = {}),
    original = (country[layout] = {}),
    geometry = (variants[layout] = {});
  const gridOf = (ext) =>
    grids.id([
      ext.width,
      ...ext.blockNames.map((n) => {
        const name = blocks.checkName(n);
        if (!names.has(name)) names.set(name, names.size);
        const i = names.get(name),
          id = read(name);
        if (layout === 'classic' || variants.classic[i] !== id) geometry[i] = id;
        return i;
      }),
    ]);
  for (let r = 0; r < maps.regionCount; r++)
    for (let l = 0; l < (maps.getRegion(r)?.locationCount ?? 0); l++) {
      const loc = maps.getLocation(r, l);
      if (!loc?.exterior?.exteriorData || !loc.mapTableData) continue;
      const map = loc.mapTableData.mapId >>> 0,
        grid = gridOf(loc.exterior.exteriorData);
      if (layout === 'classic' || layouts.classic[map] !== grid) towns[map] = grid;
      if (maps.locationReplaced(r, l)) {
        const ext = maps.readClassicLocation(r, l)?.exterior?.exteriorData;
        if (ext) original[map] = gridOf(ext);
      }
    }
  output(layout, Object.keys(towns).length, 'town grids');
}
W._resetWorldDataReplacement();
enhanced = false;
const atlas = await loadWorldAtlas(path, { served: true });
const readSpecial = reader(atlas.blocks),
  specialGrids = {};
for (const p of atlas.places.all()) {
  if (p.source === 'bay') continue;
  const loc = atlas.tamriel.provinceQuestPlaces.standAt(p.px, p.py),
    ext = loc?.exterior?.exteriorData;
  if (!ext || loc.country?.dungeon) continue;
  specialGrids[p.mapId] = grids.id([
    ext.width,
    ...ext.blockNames.map((n) => {
      const name = atlas.blocks.checkName(n);
      if (!names.has(name)) names.set(name, names.size);
      const i = names.get(name);
      if (variants.classic[i] == null) variants.classic[i] = readSpecial(name);
      return i;
    }),
  ]);
}
for (const p of rolledPlacesPastBay(atlas.tamriel)) {
  const id = atlas.tamriel.provinceQuestPlaces.standAt(p.px, p.py)?.country?.template;
  if (id != null) templates[p.mapId] = id;
}
writeFileSync(
  'src/net/gardenParcels.json',
  JSON.stringify(
    packGardenSurvey({ blocks: data.rows, grids: grids.rows, variants, layouts, country, templates, specialGrids }),
  ) + '\n',
);
