// Supplement the named farms with crop flats and field prefabs on other town blocks.
import { collectBlockFlats } from '../src/world/rmbFlats.js';
import { layoutRmbBlock, WINDMILL_MODEL_ID } from '../src/world/rmbLayout.js';
import { RMB_SIDE } from '../src/world/locationLayout.js';
import { TOWN_CROP_FIELDS } from '../src/world/townStandIns.js';
import { sowField } from '../src/world/flatFields.js';
import { GLOBAL_SCALE } from '../src/world/meshReader.js';
import { homeCandidate, homeFootprintM2 } from '../src/systems/online/onlineHomes.js';
import { homeListedOff } from '../src/net/homeListingLaw.js';
import { homeOnlinePrice } from '../src/net/homeLaw.js';
import { blockBuildingCount, makeBuildingKey } from '../src/systems/talk/talkTopics.js';
import { LIVESTOCK_PRICE } from '../src/net/farmAnimals.js';
import { cropPatches, nearestFieldOwner, mergeRanges, FARM_FIELD_MARGIN } from './farmFieldOwnership.mjs';

export function surveyResidentialFields(blocks, arch, footprint) {
  const cache = new Map(),
    buildings = new Map();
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
        // Main farm blocks already own their misc crops. Exterior building flats follow them.
        (core && i < rmb.miscFlatObjectRecords.length ? mainPlants : plants).push({ ...f, plant });
      }
      parts.push(...cropPatches(plants), ...cropPatches(mainPlants).map((p) => ({ ...p, main: true })));
      let start = 0;
      for (const m of layoutRmbBlock(df).models) {
        const spec = TOWN_CROP_FIELDS[m.modelIdNum];
        if (m.recordIndex != null || !spec) continue;
        const u = spec.rangeX / 2 + FARM_FIELD_MARGIN,
          v = spec.rangeZ / 2 + FARM_FIELD_MARGIN;
        const x = m.matrix[12],
          z = m.matrix[14],
          end = start + sowField(spec, 504, 0, 0, 0).length;
        parts.push({ rect: [x - u, z - v, x + u, z + v], start, end });
        start = end;
      }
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
        const m = exterior.find((m) => m.modelIdNum !== WINDMILL_MODEL_ID && arch.getRecordIndex(m.modelIdNum) >= 0);
        if (!m) continue;
        const ground = homeFootprintM2(arch.getMesh(arch.getRecordIndex(m.modelIdNum))?.size, GLOBAL_SCALE);
        if (ground)
          rows.push({
            record,
            ground,
            at: m.recordAt,
            box: footprint(m),
            mill: exterior.some((m) => m.modelIdNum === WINDMILL_MODEL_ID),
          });
      }
    }
    buildings.set(name, rows);
    return rows;
  }
  return (ext, town, { profiles, shapes, shapeOf, intern, map, layout }) => {
    const cells = ext.blockNames.map((n, i) => ({
      name: blocks.checkName(n),
      x: i % ext.width,
      y: Math.floor(i / ext.width),
    }));
    const claimed = new Set(town.flatMap(([, id]) => profiles[id].fields));
    const mainCrops = new Set(
      town
        .filter(([, id]) => profiles[id].crops.length)
        .map(([key]) => (key === 0x1000000 ? 0 : ((key >> 16) & 255) * 8 + ((key >> 8) & 255))),
    );
    const fields = [];
    for (const c of cells)
      for (const part of read(c.name)) {
        const cell = c.x * 8 + c.y;
        if (part.main && mainCrops.has(cell)) continue;
        if (part.group || !claimed.has(cell)) fields.push({ c, cell, part });
      }
    if (!fields.length) return;
    const shift = (rect, x, z) => rect.map((v, i) => v + (i % 2 ? z : x));
    const candidates = [];
    for (const c of cells)
      for (const b of owners(c.name)) {
        const key = makeBuildingKey(c.x, c.y, b.record);
        if (homeListedOff(map, key, undefined, layout)) continue;
        candidates.push({ ...c, ...b, key, box: shift(b.box, c.x * RMB_SIDE, c.y * RMB_SIDE) });
      }
    if (!candidates.length) return;
    const additions = new Map();
    for (const { c, cell, part } of fields) {
      const rect = shift(part.rect, c.x * RMB_SIDE, c.y * RMB_SIDE),
        h = nearestFieldOwner(rect, candidates);
      const a = additions.get(h) ?? { bounds: [], slots: new Map() };
      additions.set(h, a);
      a.bounds.push(
        shift(rect, -h.x * RMB_SIDE - h.at[0], -h.y * RMB_SIDE - h.at[2]).map((v) => Math.round(v * 100) / 100),
      );
      const add = (id, start, end) => {
        if (!a.slots.has(id)) a.slots.set(id, []);
        a.slots.get(id).push([start, end]);
      };
      if (part.group) for (const f of part.group) add('plot' + cell + '_' + f.record, f.plant, f.plant + 1);
      else add('field' + cell, part.start, part.end);
    }
    for (const [h, a] of additions) {
      const existing = town.find(([key]) => key === h.key);
      const base = homeOnlinePrice(h.ground, cells.length);
      const old = existing
        ? profiles[existing[1]]
        : {
            block: h.name,
            record: h.record,
            ...(h.mill ? { mill: true } : {}),
            base,
            crops: [],
            fields: [],
            sizes: [],
            animals: {},
          };
      const fields = [...old.fields],
        patches = [],
        sizes = [...old.sizes],
        ranges = { ...old.ranges };
      const sorted = [...a.slots].sort(([a], [b]) => a.localeCompare(b, 'en'));
      for (const [id, segments] of sorted) {
        if (id.startsWith('field')) fields.push(Number(id.slice(5)));
        else patches.push(id);
        const spans = mergeRanges(segments);
        sizes.push(spans.reduce((n, [l, r]) => n + r - l, 0));
        if (spans.length > 1 || spans[0][0] !== 0) ranges[id] = spans;
      }
      const price = Math.min(
        500000,
        old.base +
          500 * sizes.reduce((a, b) => a + b, 0) +
          LIVESTOCK_PRICE * Object.values(old.animals).reduce((n, v) => n + v.length, 0),
      );
      const id = intern({
        ...old,
        fields,
        ...(patches.length ? { patches } : {}),
        sizes,
        ...(Object.keys(ranges).length ? { ranges } : {}),
        price,
        shape: shapeOf([...(shapes[old.shape] ?? []), ...a.bounds]),
      });
      if (existing) existing[1] = id;
      else town.push([h.key, id]);
    }
  };
}
