import { DEFAULT_ACTIVATION_DISTANCE } from '../src/player/activate.js';

export const FARM_FIELD_MARGIN = DEFAULT_ACTIVATION_DISTANCE;

// Compare a field's centre with the actual building footprints in town metres.
export function nearestFieldOwner(rect, owners) {
  const x = (rect[0] + rect[2]) / 2,
    z = (rect[1] + rect[3]) / 2;
  let best = null,
    nearest = Infinity;
  for (const owner of owners) {
    const localX = x - owner.originX,
      localZ = z - owner.originZ;
    let d = Infinity;
    for (const [l, t, r, b] of owner.rects) {
      const dx = Math.max(l - localX, 0, localX - r),
        dz = Math.max(t - localZ, 0, localZ - b);
      d = Math.min(d, dx * dx + dz * dz);
    }
    if (
      d < nearest ||
      (d === nearest && (Number(owner.mill) < Number(best.mill) || (owner.mill === best.mill && owner.key < best.key)))
    ) {
      best = owner;
      nearest = d;
    }
  }
  return best;
}

export function cropPatches(flats) {
  const unseen = new Set(flats),
    patches = [];
  for (const first of unseen) {
    unseen.delete(first);
    const group = [first];
    for (const from of group)
      for (const to of unseen) {
        if (Math.hypot(from.x - to.x, from.z - to.z) > 3) continue;
        group.push(to);
        unseen.delete(to);
      }
    const xs = group.map((p) => p.x),
      zs = group.map((p) => p.z);
    patches.push({
      group,
      rect: [
        Math.min(...xs) - FARM_FIELD_MARGIN,
        Math.min(...zs) - FARM_FIELD_MARGIN,
        Math.max(...xs) + FARM_FIELD_MARGIN,
        Math.max(...zs) + FARM_FIELD_MARGIN,
      ],
    });
  }
  return patches;
}

export function mergeRanges(segments) {
  const merged = [];
  for (const [start, end] of segments.sort((a, b) => a[0] - b[0])) {
    if (merged.length && merged.at(-1)[1] === start) merged.at(-1)[1] = end;
    else merged.push([start, end]);
  }
  return merged;
}
