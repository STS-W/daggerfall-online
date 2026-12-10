import { DEFAULT_ACTIVATION_DISTANCE } from '../src/player/activate.js';

import { RMB_SIDE } from '../src/world/locationLayout.js';
import { segmentHitsRect } from '../src/world/road/roadClearance.js';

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

const clamp = (v, l, h) => Math.max(l, Math.min(v, h));

// The nearest point on the house's actual footprint must have a clear line to the animal.
// The one-block reach keeps an isolated herd outside distant yards.
export function pastureOwner(x, z, houses, barriers) {
  let best = null,
    distance = RMB_SIDE ** 2;
  for (const house of houses) {
    const [x0, z0, x1, z1] = house.box;
    if (Math.max(x0 - x, 0, x - x1) ** 2 + Math.max(z0 - z, 0, z - z1) ** 2 > distance) continue;
    let d = Infinity,
      ax,
      az;
    for (const [l, t, r, b] of house.rects) {
      const px = clamp(x, l, r),
        pz = clamp(z, t, b),
        cost = (px - x) ** 2 + (pz - z) ** 2;
      if (cost < d) {
        d = cost;
        ax = px;
        az = pz;
      }
    }
    if (
      d > distance ||
      (d === distance &&
        best &&
        (Number(house.mill) > Number(best.house.mill) ||
          (house.mill === best.house.mill && house.key >= best.house.key)))
    )
      continue;
    const left = Math.min(ax, x),
      right = Math.max(ax, x),
      top = Math.min(az, z),
      bottom = Math.max(az, z);
    if (
      barriers.some(
        ({ owner, rect: r }) =>
          owner !== house &&
          r[0] <= right &&
          r[2] >= left &&
          r[1] <= bottom &&
          r[3] >= top &&
          segmentHitsRect(ax, az, x, z, ...r),
      )
    )
      continue;
    best = { house, ax, az };
    distance = d;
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

// Many deeds share the same ground relative to the house. Store each rectangle once.
export function packFarmShapes(shapes) {
  const rects = [],
    ids = new Map();
  function index(rect) {
    const key = rect.join(',');
    if (!ids.has(key)) {
      ids.set(key, rects.length);
      rects.push(rect);
    }
    return ids.get(key);
  }
  return { shapes: shapes.map((shape) => shape.map(index)), rects };
}
