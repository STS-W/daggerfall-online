import { gardenMound } from './gardenMound.js';
import { refreshFarmSprites } from './farmVisibility.js';
import { GARDEN_SLOTS } from '../net/farmLaw.js';
import { StaticBatchBuilder, keyResolver } from '../render/staticBatch.js';
import { localAabb } from '../render/frustum.js';
import { identity, trs } from '../world/mat4.js';
import { NO_CLIMATE_REMAP } from '../world/customModels.js';
import { surfaceHeightAt } from '../world/terrain/terrainSurface.js';

const textureKey = keyResolver(NO_CLIMATE_REMAP);
let soil;

function removeModel(pixel, chunk, renderer) {
  if (!chunk.model) return;
  pixel.models.splice(pixel.models.indexOf(chunk.model), 1);
  renderer.destroyMesh(chunk.model.gpu);
  chunk.model = null;
}

export function releaseFarmSoil(pixel, renderer) {
  for (const chunk of pixel.farmSoil?.values() ?? []) removeModel(pixel, chunk, renderer);
  pixel.farmSoil?.clear();
}

// Only rebuild the nearby patch of dirt whose plants changed. Placed gardens have permanent mounds of their own.
export function refreshFarmPixel(pixel, homes, now, version, renderer) {
  const dirty = new Set();
  refreshFarmSprites(pixel.batches, homes, now, version, renderer, (node, hidden) => {
    if ((!hidden && !pixel.farmSoil?.size) || node.species || GARDEN_SLOTS.includes(node.slot)) return;
    const key = Math.floor(node.x / 32) + ',' + Math.floor(node.z / 32);
    const chunks = (pixel.farmSoil ??= new Map());
    const chunk = chunks.get(key) ?? { key, plants: new Set(), model: null };
    if (hidden === chunk.plants.has(node)) return;
    if (hidden) chunk.plants.add(node);
    else chunk.plants.delete(node);
    chunks.set(key, chunk);
    dirty.add(chunk);
  });
  for (const chunk of dirty) {
    removeModel(pixel, chunk, renderer);
    if (!chunk.plants.size) {
      pixel.farmSoil.delete(chunk.key);
      continue;
    }
    soil ??= gardenMound();
    const batch = new StaticBatchBuilder();
    for (const { x, y, z } of chunk.plants) {
      const ground = Math.max(y, surfaceHeightAt(pixel.samples, x, z));
      batch.add(soil, trs(x, ground, z, 0, 0, 0), textureKey);
    }
    const mesh = batch.finish();
    chunk.model = {
      gpu: renderer.createMesh(mesh, { bounds: mesh.bounds }),
      local: identity(),
      _box: localAabb(mesh.positions),
      texRemap: NO_CLIMATE_REMAP,
    };
    pixel.models.push(chunk.model);
  }
}
