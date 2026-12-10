// @ts-check
import { DECOR_SCALE_MIN, DECOR_SCALE_MAX } from './decorLaw.js';
import survey from './farmProperties.json' with { type: 'json' };
import { material as materialOf } from './nodeLaw.js';
import { PLANT_GROUP_TEMPLATES } from './professionLaw.js';

export const FARM_DAILY_LIMIT = 500;
export const farmYield = (specs) => (specs?.[50] === 'gardener' ? 2 : 1);
export const isGardenSlot = (id) => typeof id === 'string' && /^bed[1-9][0-9]*$/.test(id);
export const gardenSlots = (plots) => Object.keys(plots ?? {}).filter((id) => isGardenSlot(id) && plots[id]?.offset);
export function nextGardenSlot(plots) {
  let n = 1;
  while (Object.hasOwn(plots, 'bed' + n)) n++;
  return 'bed' + n;
}
export const GARDEN_SPOT_PRICE = 200;
export const gardenBuildCost = (size, previousSize = 0) => Math.max(0, size - previousSize) * GARDEN_SPOT_PRICE;
const plantable = new Set([
  ...Object.entries(PLANT_GROUP_TEMPLATES).flatMap(([group, ids]) => ids.map((id) => `${group}:${id}`)),
  'reagent:nectar',
  'food:apple',
  'food:orange',
  'food:mushroom',
]);
export const canPlant = (key) => plantable.has(key);
/** Real days from planting or harvest, based on the planted material's own tier. */
export const farmGrowDays = (key) => materialOf(key).tier * 2;

// Generated country locations inherit the exterior of a named Bay template.
let provincialTemplates;
const indexes = new Map();
function townIndex(key, groups) {
  if (!indexes.has(key)) {
    const index = new Map();
    for (const [properties, towns] of groups) {
      const homes = new Map(properties.map(([bk, id]) => [bk, survey.profiles[id]]));
      for (const town of towns) index.set(town, homes);
    }
    indexes.set(key, index);
  }
  return indexes.get(key);
}
export function farmTown(map, layout = null) {
  if (layout != null && typeof layout !== 'string') return null;
  const name =
    layout
      ?.split('+')
      .map((v) => v.split('@')[0])
      .sort()
      .join('+') || 'classic';
  if (!Object.hasOwn(survey.layouts, name)) return null;
  const groups = survey.layouts[name];
  const index = townIndex(name, typeof groups === 'string' ? survey.layouts[groups] : groups);
  if (index.has(map)) return index.get(map);
  if (!provincialTemplates) {
    provincialTemplates = new Map();
    for (const [template, towns] of Object.entries(survey.provinces))
      for (const town of towns) provincialTemplates.set(town, Number(template));
  }
  const template = provincialTemplates.get(map);
  return template === undefined
    ? null
    : (townIndex('province:' + name, survey.provincialLayouts[name]).get(template) ?? null);
}
export const farmProperty = (map, key, layout = null) => farmTown(map, layout)?.get(key) ?? null;

// Closest harvestable ingredients for the 24 pictures in classic TEXTURE.301.
const CROP_MATERIAL = [
  'p1:8',
  'p1:8',
  'p1:9',
  'p1:11',
  'p1:11',
  'p1:16',
  'p1:8',
  'p1:9',
  'p1:9',
  'p1:9',
  'p1:13',
  'p1:16',
  'p1:12',
  'p2:22',
  'p1:16',
  'p1:9',
  'p1:11',
  'p1:10',
  'p1:9',
  'p1:17',
  'p1:13',
  'p1:17',
  'p1:18',
  'p1:15',
];
// Each kind of authored crop in the house block is one bed. A satellite field is one bed.
export function farmBeds(profile, plots = null) {
  const beds = gardenSlots(plots).map((id) => ({ id, material: null }));
  if (profile) {
    for (const r of profile.crops) beds.push({ id: `crop${r}`, material: CROP_MATERIAL[r] });
    for (const cell of profile.fields) beds.push({ id: `field${cell}`, material: 'p1:13' });
    for (const id of profile.patches ?? []) beds.push({ id, material: CROP_MATERIAL[Number(id.split('_')[1])] });
  }
  return beds;
}
// A bed planted by an older client supplies the defaults for its untouched spots.
export const farmSpot = (bed, plant) => bed?.spots?.[plant] ?? bed;
export function publicPlants(plots) {
  const result = {};
  for (const [id, bed] of Object.entries(plots)) {
    if (id === 'stock') {
      result.stock = bed;
      continue;
    }
    const spots = Object.fromEntries(Object.entries(bed.spots ?? {}).map(([n, spot]) => [n, spot.material]));
    if (bed.offset || Object.keys(spots).length) {
      result[id] = {
        ...(bed.planted ? { material: bed.material } : {}),
        ...(bed.offset ? { offset: bed.offset, ...(bed.size ? { size: bed.size } : {}), ...farmPose(bed) } : {}),
        ...(Object.keys(spots).length ? { spots } : {}),
      };
    } else if (bed.planted) result[id] = bed.material;
  }
  return result;
}

export function publicFarmView(savedPlots, savedPicks, now) {
  if ((!savedPlots || savedPlots === '{}') && (!savedPicks || savedPicks === '{}')) return {};
  const plots = JSON.parse(savedPlots || '{}'),
    rest = JSON.parse(savedPicks || '{}');
  for (const [slot, bed] of Object.entries(plots)) {
    const legacyGrowing = bed.planted && bed.ready > now;
    if (legacyGrowing) rest[slot + ':*'] = bed.ready;
    for (const [i, spot] of Object.entries(bed.spots ?? {})) {
      const key = slot + ':' + i;
      if (spot.ready > now || legacyGrowing) rest[key] = Math.max(rest[key] ?? 0, spot.ready);
    }
  }
  return {
    ...(savedPlots && savedPlots !== '{}' ? { plants: publicPlants(plots) } : {}),
    ...(Object.keys(rest).length ? { farmRest: rest, farmNow: now } : {}),
  };
}

const yardShapes = new Map();
export function farmRects(profile) {
  if (!profile) return null;
  const id = profile.shape;
  if (!yardShapes.has(id))
    yardShapes.set(
      id,
      survey.shapes[id]?.map((i) => survey.rects[i]),
    );
  return yardShapes.get(id);
}
// Crop patterns store centimetres relative to each patch's bounds; matching patches share one pattern.
export function clearOfFieldPlants(profile, x, z, radius) {
  const rects = farmRects(profile);
  return (profile?.cropPatterns ?? []).every((id, i) => {
    const [l, t, r, b] = rects[i];
    if (x + radius < l || z + radius < t || x - radius > r || z - radius > b) return true;
    const points = survey.cropPatterns[id];
    const gap = radius + SOIL_RADIUS;
    for (let j = 0; j < points.length; j += 2)
      if (Math.abs(x - l - points[j] / 100) < gap && Math.abs(z - t - points[j + 1] / 100) < gap) return false;
    return true;
  });
}
// Only authored crop rows can be harvested while standing on a painted path through the field.
export const farmCropRects = (profile) =>
  profile?.cropBounds == null ? farmRects(profile) : farmRects(profile)?.slice(0, profile.cropBounds);
export const inField = (rects, x, z, pad = 0) =>
  rects?.some(([x0, z0, x1, z1]) => x >= x0 - pad && z >= z0 - pad && x <= x1 + pad && z <= z1 + pad) ?? false;

export function farmFieldsForRead(map, key, stored = null) {
  if (stored?.legacyFarmYard && Array.isArray(stored.pos)) {
    const [x, , z] = stored.pos;
    if (Math.max(Math.abs(x), Math.abs(z)) <= 1024) return [[x, z, x, z]];
  }
  return Object.keys(survey.layouts).flatMap((layout) => farmRects(farmProperty(map, key, layout)) ?? []);
}

const halfSpacing = 0.6;
export const SOIL_RADIUS = 0.43;
// The free ground between the rims of adjacent mounds in a four-spot square.
export const GARDEN_CLEARANCE = 2 * (halfSpacing - SOIL_RADIUS);
export const GARDEN_ACCESS_CLEARANCE = 0.5;
// Translated and rotated points can round to either side of a touching boundary.
export const meetsGardenClearance = (distance, minimum) => distance >= minimum - 1e-9;
const gardens = [
  [[0, 0]],
  [
    [-halfSpacing, 0],
    [halfSpacing, 0],
  ],
  [
    [-halfSpacing, -0.5],
    [halfSpacing, -0.5],
    [0, halfSpacing],
  ],
  [
    [-halfSpacing, -halfSpacing],
    [halfSpacing, -halfSpacing],
    [halfSpacing, halfSpacing],
    [-halfSpacing, halfSpacing],
  ],
];
export const gardenSpots = (size = 4) => (Number.isInteger(size) ? (gardens[size - 1] ?? []) : []);
export function farmPose({ yaw = 0, scale = 1 } = {}) {
  return { ...(yaw ? { yaw } : {}), ...(scale !== 1 ? { scale } : {}) };
}
export const farmPoseOk = ({ yaw = 0, scale = 1 }) =>
  Number.isFinite(yaw) &&
  Math.abs(yaw) <= 180 &&
  Number.isFinite(scale) &&
  scale >= DECOR_SCALE_MIN &&
  scale <= DECOR_SCALE_MAX;
export function posedSpots(size, { yaw = 0, scale = 1 } = {}) {
  const a = (yaw * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return gardenSpots(size).map(([x, z]) => [scale * (x * c + z * s), scale * (z * c - x * s)]);
}
export function gardenFoot(size, pose = {}) {
  const spots = posedSpots(size, pose);
  const radius = SOIL_RADIUS * (pose.scale ?? 1);
  if (!spots.length) return [];
  const xs = spots.map((p) => p[0]),
    zs = spots.map((p) => p[1]);
  const l = Math.min(...xs) - radius,
    r = Math.max(...xs) + radius,
    t = Math.min(...zs) - radius,
    b = Math.max(...zs) + radius;
  return [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ];
}

export function gardenRoom(offset, beds, size = 4, pose = {}) {
  if (!gardenSpots(size).length || !Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite))
    return false;
  return posedSpots(size, pose).every(([dx, dz]) =>
    beds.every(
      (b) =>
        !b.offset ||
        posedSpots(b.size, b).every(([bx, bz]) =>
          meetsGardenClearance(
            Math.hypot(offset[0] + dx - b.offset[0] - bx, offset[1] + dz - b.offset[1] - bz),
            ((pose.scale ?? 1) + (b.scale ?? 1)) * SOIL_RADIUS + GARDEN_CLEARANCE,
          ),
        ),
    ),
  );
}
/** Number of independently pickable models in the surveyed bed. */
export function farmPlantCount(profile, slot, plots = null) {
  if (isGardenSlot(slot)) return plots?.[slot]?.offset ? gardenSpots(plots[slot].size).length : 0;
  if (!profile) return 0;
  const beds = [
    ...profile.crops.map((r) => `crop${r}`),
    ...profile.fields.map((cell) => `field${cell}`),
    ...(profile.patches ?? []),
  ];
  return profile.sizes[beds.indexOf(slot)] ?? 0;
}

// Spot numbers come from the block's draw order. A field split between two
// properties keeps those numbers so already planted spots retain their identity.
export function farmHasSpot(profile, slot, plant, plots = null) {
  if (!Number.isSafeInteger(plant) || plant < 0) return false;
  const ranges = profile?.ranges?.[slot];
  return ranges
    ? ranges.some(([start, end]) => plant >= start && plant < end)
    : plant < farmPlantCount(profile, slot, plots);
}
