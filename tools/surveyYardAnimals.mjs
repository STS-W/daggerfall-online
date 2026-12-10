// Associate authored town animals with the closest building footprint. A normal yard
// keeps its six-metre margin; a farm's surveyed pens are handled by farmSurvey.
import { dfMeshToModel, GLOBAL_SCALE } from '../src/world/meshReader.js';
import { localAabb, transformedAabb } from '../src/render/frustum.js';
import { collectBlockFlats } from '../src/world/rmbFlats.js';
import { layoutRmbBlock } from '../src/world/rmbLayout.js';
import { homeCandidate, homeFootprintM2 } from '../src/systems/online/onlineHomes.js';
import { farmSpecies } from '../src/net/farmAnimals.js';
import { YARD_MARGIN } from '../src/scenes/homeYards.js';

export function surveyYardAnimals(blocks, arch) {
  const cache = new Map(),
    meshes = new Map();
  function survey(name) {
    const df = blocks.getBlockByName(name);
    if (!df?.rmbBlock || /^FARM[AB]A\d\d\.RMB$/.test(name)) return [];
    const flats = collectBlockFlats(df, 0).filter((f) => farmSpecies(f.archive, f.record));
    if (!flats.length) return [];
    const buildings = new Map();
    for (const m of layoutRmbBlock(df).models) {
      if (!m.recordAt || !Number.isSafeInteger(m.recordIndex)) continue;
      if (!meshes.has(m.modelIdNum)) {
        const idx = arch.getRecordIndex(m.modelIdNum),
          mesh = idx >= 0 && arch.getMesh(idx);
        meshes.set(
          m.modelIdNum,
          mesh ? localAabb(dfMeshToModel(mesh, () => ({ width: 64, height: 64 })).positions) : null,
        );
      }
      const box = meshes.get(m.modelIdNum);
      if (!box) continue;
      const b = buildings.get(m.recordIndex) ?? {
        record: m.recordIndex,
        ground: homeFootprintM2(arch.getMesh(arch.getRecordIndex(m.modelIdNum))?.size, GLOBAL_SCALE),
        at: m.recordAt,
        boxes: [],
        animals: {},
        addresses: {},
      };
      b.boxes.push(transformedAabb(box, m.matrix));
      buildings.set(m.recordIndex, b);
    }
    for (const f of flats) {
      const species = farmSpecies(f.archive, f.record);
      let nearest = null,
        distance = Infinity;
      for (const b of buildings.values())
        for (const [x0, , z0, x1, , z1] of b.boxes) {
          const dx = Math.max(x0 - f.x, 0, f.x - x1),
            dz = Math.max(z0 - f.z, 0, f.z - z1);
          if (Math.max(dx, dz) > YARD_MARGIN) continue;
          const d = Math.hypot(dx, dz);
          if (d < distance) {
            nearest = b;
            distance = d;
          }
        }
      if (!nearest) continue;
      const i = nearest.record,
        r = df.rmbBlock;
      if (
        !r.subRecords[i]?.interior.block3dObjectRecords.length ||
        !homeCandidate({ ...r.fldHeader.buildingDataList[i], buildingKey: 1 })
      )
        continue;
      const { at, animals, addresses } = nearest;
      (animals[species] ??= []).push([f.x - at[0], f.z - at[2]].map((v) => Math.round(100 * v) / 100));
      (addresses[species] ??= []).push([f.x, f.z].map((v) => Math.round(v * 100)).join(','));
    }
    return [...buildings.values()]
      .filter((b) => Object.keys(b.animals).length)
      .map(({ record, animals, addresses, ground }) => ({ block: name, record, animals, addresses, ground }));
  }
  return (name) => {
    if (!cache.has(name)) cache.set(name, survey(name));
    return cache.get(name);
  };
}
