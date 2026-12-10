// @ts-check
import { DECOR_YARD_POS_MAX } from './decorLaw.js';
import survey from './farmProperties.json' with { type: 'json' };
import { material as materialOf } from './nodeLaw.js';
import { PLANT_GROUP_TEMPLATES } from './professionLaw.js';

export const farmYield = (specs) => (specs?.[50] === 'gardener' ? 2 : 1);
export const GARDEN_SLOTS = ['bed1', 'bed2', 'bed3', 'bed4'];
const plantable = new Set([
  ...Object.entries(PLANT_GROUP_TEMPLATES).flatMap(([group, ids]) => ids.map((id) => `${group}:${id}`)),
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
export function farmTown(map, layout = null) {
  if (layout != null && typeof layout !== 'string') return null;
  const name =
    layout
      ?.split('+')
      .map((v) => v.split('@')[0])
      .sort()
      .join('+') || 'classic';
  if (!Object.hasOwn(survey.layouts, name)) return null;
  let index = indexes.get(name);
  if (!index) {
    index = new Map();
    const groups = survey.layouts[name];
    for (const [properties, towns] of typeof groups === 'string' ? survey.layouts[groups] : groups) {
      const homes = new Map(properties.map(([key, id]) => [key, survey.profiles[id]]));
      for (const town of towns) index.set(town, homes);
    }
    indexes.set(name, index);
  }
  if (index.has(map)) return index.get(map);
  if (!provincialTemplates) {
    provincialTemplates = new Map();
    for (const [template, towns] of Object.entries(survey.provinces))
      for (const town of towns) provincialTemplates.set(town, Number(template));
  }
  const template = provincialTemplates.get(map);
  return template === undefined ? null : farmTown(template);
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
export function farmBeds(profile) {
  const beds = GARDEN_SLOTS.map((id) => ({ id, material: null }));
  if (profile) {
    for (const r of profile.crops) beds.push({ id: `crop${r}`, material: CROP_MATERIAL[r] });
    for (const cell of profile.fields) beds.push({ id: `field${cell}`, material: 'p1:13' });
  }
  return beds;
}
// A bed planted by an older client supplies the defaults for its untouched spots.
export const farmSpot = (bed, plant) => bed?.spots?.[plant] ?? bed;
export function publicPlants(plots) {
  const result = {};
  for (const [id, bed] of Object.entries(plots)) {
    const spots = Object.fromEntries(Object.entries(bed.spots ?? {}).map(([n, spot]) => [n, spot.material]));
    if (bed.offset || Object.keys(spots).length) {
      result[id] = {
        ...(bed.planted ? { material: bed.material } : {}),
        ...(bed.offset ? { offset: bed.offset } : {}),
        ...(Object.keys(spots).length ? { spots } : {}),
      };
    } else if (bed.planted) result[id] = bed.material;
  }
  return result;
}

export const farmRects = (profile) => (profile ? survey.shapes[profile.shape] : null);
export const inField = (rects, x, z, pad = 0) =>
  rects?.some(([x0, z0, x1, z1]) => x >= x0 - pad && z >= z0 - pad && x <= x1 + pad && z <= z1 + pad) ?? false;

export function farmFieldsForRead(map, key) {
  return Object.keys(survey.layouts).flatMap((layout) => farmRects(farmProperty(map, key, layout)) ?? []);
}

export const GARDEN_FOOT = [
  [-0.6, -0.6],
  [0.6, -0.6],
  [0.6, 0.6],
  [-0.6, 0.6],
];

// The yard host checks the building, roads and neighbors against the drawn world.
// The account also bounds the submitted plot and enforces spacing between purchased beds.
export function gardenRoom(offset, beds) {
  return (
    Array.isArray(offset) &&
    offset.length === 2 &&
    offset.every(Number.isFinite) &&
    beds.every((b) => !b.offset || Math.abs(offset[0] - b.offset[0]) >= 1.2 || Math.abs(offset[1] - b.offset[1]) >= 1.2)
  );
}
export function gardenOffsetOk(offset, profile, beds) {
  return (
    gardenRoom(offset, beds) &&
    GARDEN_FOOT.every(([dx, dz]) => {
      const x = offset[0] + dx,
        z = offset[1] + dz;
      return Math.max(Math.abs(x), Math.abs(z)) <= DECOR_YARD_POS_MAX || inField(farmRects(profile), x, z);
    })
  );
}

/** Number of independently pickable models in the surveyed bed. */
export function farmPlantCount(profile, slot) {
  if (GARDEN_SLOTS.includes(slot)) return GARDEN_FOOT.length;
  if (!profile) return 0;
  const beds = [...profile.crops.map((r) => `crop${r}`), ...profile.fields.map((cell) => `field${cell}`)];
  return profile.sizes[beds.indexOf(slot)] ?? 0;
}
