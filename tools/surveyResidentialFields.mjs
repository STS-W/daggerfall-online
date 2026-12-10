// Build each deed from its crop patches, field prefabs and reachable pasture.
import { surveyPastures } from './surveyPastures.mjs';
import { collectBlockFlats } from '../src/world/rmbFlats.js';
import { layoutRmbBlock, WINDMILL_MODEL_ID } from '../src/world/rmbLayout.js';
import { RMB_SIDE } from '../src/world/locationLayout.js';
import { TOWN_CROP_FIELDS } from '../src/world/townStandIns.js';
import { classicModelIdOf, customModelFor } from '../src/world/customModels.js';
import { blockSolids, sowField } from '../src/world/flatFields.js';
import { dfMeshToModel, GLOBAL_SCALE } from '../src/world/meshReader.js';
import { footRectsAt, modelFootRects } from '../src/scenes/homeYards.js';
import { homeCandidate, homeFootprintM2 } from '../src/systems/online/onlineHomes.js';
import { homeListedOff } from '../src/net/homeListingLaw.js';
import { homeOnlinePrice } from '../src/net/homeLaw.js';
import { blockBuildingCount, makeBuildingKey } from '../src/systems/talk/talkTopics.js';
import { LIVESTOCK_PRICE } from '../src/net/farmAnimals.js';
import {
  cropPatches,
  farmReach,
  ISOLATED_FARM_REACH,
  nearestFieldOwner,
  mergeRanges,
  FARM_FIELD_MARGIN,
} from './farmFieldOwnership.mjs';

export function surveyResidentialFields(blocks, arch, enhanced = false, patternOf = null) {
  const cache = new Map(),
    buildings = new Map(),
    buildingCounts = new Map(),
    feet = new Map();
  const meshes = new Map();
  function classicMesh(id) {
    if (!meshes.has(id)) {
      const i = arch.getRecordIndex(id);
      meshes.set(id, i < 0 ? null : dfMeshToModel(arch.getMesh(i), () => ({ width: 64, height: 64 })));
    }
    return meshes.get(id);
  }
  function footprint(m) {
    if (!feet.has(m.modelIdNum)) {
      const cpu =
        customModelFor(m.modelIdNum, { classicModel: classicMesh }) ?? classicMesh(classicModelIdOf(m.modelIdNum));
      feet.set(m.modelIdNum, cpu ? modelFootRects(cpu.positions, cpu.indices) : []);
    }
    return footRectsAt(feet.get(m.modelIdNum), m.matrix);
  }
  const pastures = surveyPastures(blocks, arch, enhanced, footprint);
  function read(name) {
    if (cache.has(name)) return cache.get(name);
    const df = blocks.getBlockByName(name),
      rmb = df?.rmbBlock,
      parts = [];
    if (rmb) {
      const core = /^FARM[AB]A0\d\.RMB$/.test(name),
        counts = new Map();
      const plants = [],
        mainPlants = [];
      for (const [i, f] of collectBlockFlats(df, 0).entries()) {
        if (f.archive !== 301 || f.record < 0 || f.record >= 24) continue;
        const plant = counts.get(f.record) ?? 0;
        counts.set(f.record, plant + 1);
        // Keep the existing local crop slots for a farmhouse or mill that still owns its misc crops.
        (core && i < rmb.miscFlatObjectRecords.length ? mainPlants : plants).push({ ...f, plant });
      }
      parts.push(...cropPatches(plants), ...cropPatches(mainPlants).map((p) => ({ ...p, main: true })));
      let ordinal = 0;
      const models = layoutRmbBlock(df, { enhanced }).models;
      const solid = blockSolids(models, (m) =>
        m.enhancedOnly && !enhanced
          ? null
          : (customModelFor(m.modelIdNum, { classicModel: classicMesh }) ??
            classicMesh(classicModelIdOf(m.modelIdNum))),
      );
      for (const m of models) {
        const spec = TOWN_CROP_FIELDS[m.modelIdNum];
        if (m.recordIndex != null || !spec) continue;
        const u = spec.rangeX / 2 + FARM_FIELD_MARGIN,
          v = spec.rangeZ / 2 + FARM_FIELD_MARGIN;
        const x = m.matrix[12],
          z = m.matrix[14],
          spots = sowField(spec, 504, x, m.matrix[13], z, { solid, nextSpot: () => ordinal++ });
        const ranges = mergeRanges(spots.map((f) => [f.farmPlant, f.farmPlant + 1]));
        if (ranges.length) parts.push({ rect: [x - u, z - v, x + u, z + v], ranges, spots });
      }
    }
    if (patternOf)
      for (const p of parts) {
        p.pattern = patternOf(
          (p.group ?? p.spots).flatMap((f) => [
            Math.round((f.x - p.rect[0]) * 100),
            Math.round((f.z - p.rect[1]) * 100),
          ]),
        );
        delete p.spots;
      }
    cache.set(name, parts);
    return parts;
  }
  function owners(name) {
    if (buildings.has(name)) return buildings.get(name);
    const df = blocks.getBlockByName(name),
      rows = [];
    if (df?.rmbBlock) {
      const r = df.rmbBlock,
        models = layoutRmbBlock(df).models;
      for (let record = 0; record < blockBuildingCount(df); record++) {
        const sub = r.subRecords[record];
        if (
          !sub?.interior.block3dObjectRecords.length ||
          !homeCandidate({ ...r.fldHeader.buildingDataList[record], buildingKey: 1 })
        )
          continue;
        const exterior = models.filter((m) => m.recordIndex === record);
        const parts = exterior.filter(
          (m) => m.modelIdNum !== WINDMILL_MODEL_ID && arch.getRecordIndex(m.modelIdNum) >= 0,
        );
        const m = parts[0];
        if (!m) continue;
        const ground = homeFootprintM2(arch.getMesh(arch.getRecordIndex(m.modelIdNum))?.size, GLOBAL_SCALE);
        if (ground)
          rows.push({
            record,
            ground,
            at: m.recordAt,
            rects: parts.flatMap(footprint),
            mill: exterior.some((m) => m.modelIdNum === WINDMILL_MODEL_ID),
          });
      }
    }
    buildingCounts.set(
      name,
      df?.rmbBlock?.subRecords?.filter((sub) => sub.interior?.block3dObjectRecords?.length > 0).length ?? 0,
    );
    buildings.set(name, rows);
    return rows;
  }
  return (ext, town, { shapeOf, intern, map, layout, reach = farmReach(), agricultural = false }) => {
    const cells = ext.blockNames.map((n, i) => ({
      name: blocks.checkName(n),
      x: i % ext.width,
      y: Math.floor(i / ext.width),
    }));
    const fields = cells.flatMap((c) => read(c.name).map((part) => ({ c, cell: c.x * 8 + c.y, part })));
    const stock = cells.some((c) => pastures.has(c.name));
    if (!fields.length && !stock) return;
    const shift = (rect, x, z) => rect.map((v, i) => v + (i % 2 ? z : x));
    const candidates = [];
    for (const c of cells)
      for (const b of owners(c.name)) {
        const key = makeBuildingKey(c.x, c.y, b.record);
        if (!b.rects.length || homeListedOff(map, key, undefined, layout)) continue;
        candidates.push({ ...c, ...b, key, originX: c.x * RMB_SIDE, originZ: c.y * RMB_SIDE });
      }
    if (!candidates.length) return;
    if (agricultural && candidates.length === 1 && cells.reduce((n, c) => n + buildingCounts.get(c.name), 0) === 1)
      reach = ISOLATED_FARM_REACH;
    const additions = new Map();
    for (const { c, cell, part } of fields) {
      const rect = shift(part.rect, c.x * RMB_SIDE, c.y * RMB_SIDE),
        h = nearestFieldOwner(rect, candidates, reach);
      if (!h) continue;
      const a = additions.get(h) ?? { bounds: [], slots: new Map() };
      additions.set(h, a);
      if (patternOf) (a.cropPatterns ??= []).push(part.pattern);
      a.bounds.push(
        shift(rect, -h.x * RMB_SIDE - h.at[0], -h.y * RMB_SIDE - h.at[2]).map((v) => Math.round(v * 100) / 100),
      );
      const add = (id, start, end) => {
        if (!a.slots.has(id)) a.slots.set(id, []);
        a.slots.get(id).push([start, end]);
      };
      if (part.group) {
        const local =
          part.main && c.x === h.x && c.y === h.y && (h.mill || h.record === (h.name.endsWith('00.RMB') ? 6 : 0));
        for (const f of part.group)
          add(local ? 'crop' + f.record : 'plot' + cell + '_' + f.record, f.plant, f.plant + 1);
      } else for (const [start, end] of part.ranges) add('field' + cell, start, end);
    }
    if (stock) pastures.assign(cells, candidates, additions, reach);
    for (const [h, a] of additions) {
      const base = homeOnlinePrice(h.ground, cells.length);
      const crops = [],
        fields = [],
        patches = [],
        sizes = [],
        ranges = {};
      for (const slot of a.slots.keys()) {
        if (slot.startsWith('crop')) crops.push(Number(slot.slice(4)));
        else if (slot.startsWith('field')) fields.push(Number(slot.slice(5)));
        else patches.push(slot);
      }
      crops.sort((a, b) => a - b);
      patches.sort();
      for (const slot of [...crops.map((r) => 'crop' + r), ...fields.map((c) => 'field' + c), ...patches]) {
        const spans = mergeRanges(a.slots.get(slot));
        sizes.push(spans.reduce((n, [l, r]) => n + r - l, 0));
        if (spans.length > 1 || spans[0][0] !== 0) ranges[slot] = spans;
      }
      const price = Math.min(
        500000,
        base +
          500 * sizes.reduce((a, b) => a + b, 0) +
          LIVESTOCK_PRICE * Object.values(a.stock?.animals ?? {}).reduce((n, v) => n + v.length, 0),
      );
      const id = intern({
        block: h.name,
        record: h.record,
        ...(h.mill ? { mill: true } : {}),
        base,
        animals: {},
        ...a.stock,
        ...(a.stock ? { cropBounds: a.cropBounds } : {}),
        crops,
        ...(a.cropPatterns ? { cropPatterns: a.cropPatterns } : {}),
        fields,
        ...(patches.length ? { patches } : {}),
        sizes,
        ...(Object.keys(ranges).length ? { ranges } : {}),
        price,
        shape: shapeOf(a.bounds),
      });
      town.push([h.key, id]);
    }
  };
}
