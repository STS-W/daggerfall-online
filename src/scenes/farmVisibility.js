// Move only the affected billboard batch. The soil's interaction target stays in place.
const nodes = new WeakMap();
export const tagFarmCenter = (center, node) => nodes.set(center, node);
export const farmCenter = (center) => nodes.get(center);
export function registerFarmBatch(batch, centers) {
  if (farmCenter(centers[0])) batch.farmVisibility = { centers, mask: new Uint8Array(centers.length), next: 0 };
}
export function refreshFarmSprites(batches, homes, nowS, version, renderer) {
  for (const batch of batches ?? []) {
    const state = batch.farmVisibility;
    if (!state || (state.version === version && nowS < state.next)) continue;
    let changed = false;
    state.version = version;
    state.next = Infinity;
    state.centers.forEach((c, i) => {
      const n = farmCenter(c),
        due = homes?.get(n.bk)?.farmRest?.[n.slot + ':' + n.plant] ?? 0;
      const hidden = due > nowS ? 1 : 0;
      if (hidden) state.next = Math.min(state.next, due);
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
