import { homeDecorShownHere } from '../systems/online/homeMute.js';
import { FELLED } from '../ai/cover.js';

// The indexed body and cover share the original billboard centre. Soil targets keep their own coordinates.
const nodes = new WeakMap();
export const tagFarmCenter = (center, node) => nodes.set(center, node);
export const farmCenter = (center) => nodes.get(center);
function visibleFarmRest(homes, node) {
  const home = homes?.get(node.bk);
  return home?.farmRest && homeDecorShownHere(home, node.map) ? home.farmRest : null;
}
const dueOf = (rest, node) => rest?.[node.slot + ':' + node.plant] ?? rest?.[node.slot + ':*'] ?? 0;
export const farmDue = (homes, node) => dueOf(visibleFarmRest(homes, node), node);
export function registerFarmBatch(batch, centers) {
  if (farmCenter(centers[0])) batch.farmVisibility = { centers, mask: new Uint8Array(centers.length), next: 0 };
}
export function refreshFarmSprites(batches, homes, nowS, version, renderer, onVisibility = null) {
  let restByHome;
  for (const batch of batches ?? []) {
    const state = batch.farmVisibility;
    if (!state || (state.version === version && nowS < state.next)) continue;
    restByHome ??= new Map();
    const first = state.version === undefined;
    let changed = false;
    state.version = version;
    state.next = Infinity;
    state.centers.forEach((c, i) => {
      const n = farmCenter(c);
      if (!restByHome.has(n.bk)) restByHome.set(n.bk, visibleFarmRest(homes, n));
      const due = dueOf(restByHome.get(n.bk), n);
      const hidden = due > nowS ? 1 : 0;
      if (hidden) state.next = Math.min(state.next, due);
      if (hidden) FELLED.add(c);
      else FELLED.delete(c);
      if (first || state.mask[i] !== hidden) onVisibility?.(n, !!hidden);
      if (state.mask[i] !== hidden) {
        state.mask[i] = hidden;
        changed = true;
      }
    });
    if (changed)
      renderer.moveBillboardBatch(
        batch,
        state.centers.map((c, i) => (state.mask[i] ? [c[0], c[1] - 1024, c[2]] : c)),
      );
  }
}
