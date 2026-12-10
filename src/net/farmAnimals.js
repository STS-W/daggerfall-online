import { posedSpots, SOIL_RADIUS } from './farmLaw.js';
import { FORAGING_GROUP } from '../systems/foraging/foragingLaw.js';
import { SKINNING_KNIFE } from './professionLaw.js';

// Livestock use the species of the placed billboard in the farm block.
export const ANIMAL_REGROW_S = 2 * 86_400;
export const LIVESTOCK_PRICE = 200;
export const FARM_ANIMALS = Object.freeze({
  cattle: { radius: 1.4, picture: [201, 3], name: 'Cattle', goods: ['hide:boar', 'food:meat'] },
  pig: { radius: 0.9, picture: [201, 5], name: 'Pig', goods: ['hide:boar', 'food:meat', 'part:tooth'] },
  sheep: { radius: 0.9, picture: [10010, 15], name: 'Sheep', goods: ['hide:boar', 'food:meat'] },
  chicken: { radius: 0.45, picture: [10010, 5], name: 'Chicken', goods: ['food:meat', 'food:egg'] },
});

export function livestockYield(species, specs) {
  return FARM_ANIMALS[species].goods.map((material) => ({
    material,
    qty: material === 'food:meat' && specs?.[100] === 'butcher' ? 2 : 1,
  }));
}

export function farmSpecies(archive, record) {
  if (archive === 201) {
    if (record === 3 || record === 4) return 'cattle';
    if (record === 5 || record === 6) return 'pig';
  }
  if (archive === 10010 || archive === 1010) {
    if ([18, 19, 20].includes(record)) return 'cattle';
    if ([15, 16, 17].includes(record)) return 'sheep';
    if ([3, 4, 5, 6, 22, 23, 24, 25].includes(record)) return 'chicken';
  }
  return null;
}

// Coincident sprites of the same species keep separate harvests. Other sprites can be skipped or reordered.
export function livestockAddress(x, z, seen) {
  const at = Math.round(x * 100) + ',' + Math.round(z * 100);
  const count = seen.get(at) ?? 0;
  seen.set(at, count + 1);
  return count ? at + '#' + count : at;
}

export function animalAt(profile, plots, slot, plant) {
  if (!Number.isSafeInteger(plant) || plant < 0) return null;
  if (slot === 'stock') return plots.stock?.[plant]?.species ?? null;
  for (const [species, locations] of Object.entries(profile?.animals ?? {})) {
    if (slot !== 'animal-' + species) continue;
    const numbers = profile.numbers?.[species];
    if (numbers ? numbers.includes(plant) : plant < locations.length) return species;
  }
  return null;
}

export function farmKnife(pack) {
  return pack?.items?.find(
    (item) =>
      item?.group === FORAGING_GROUP &&
      item.templateIndex === SKINNING_KNIFE.templateIndex &&
      Number.isSafeInteger(item.currentCondition) &&
      item.currentCondition > 0,
  );
}

export function wearFarmKnife(pack) {
  const knife = farmKnife(pack);
  if (!knife) return null;
  const index = pack.items.indexOf(knife);
  if (--knife.currentCondition === 0) pack.items.splice(index, 1);
  return () => {
    if (knife.currentCondition++ === 0) pack.items.splice(index, 0, knife);
  };
}

export function animalFoot(radius) {
  return [
    [-radius, -radius],
    [-radius, radius],
    [radius, radius],
    [radius, -radius],
  ];
}

export function livestockRoom(offset, radius, profile, plots, furniture = []) {
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return false;
  const overlaps = ([x, z], other) =>
    Math.abs(offset[0] - x) < radius + other && Math.abs(offset[1] - z) < radius + other;
  for (const [species, locations] of Object.entries(profile?.animals ?? {}))
    if (locations.some((p) => overlaps(p, FARM_ANIMALS[species].radius))) return false;
  for (const animal of plots.stock ?? [])
    if (overlaps(animal.offset, FARM_ANIMALS[animal.species].radius * (animal.scale ?? 1))) return false;
  if (
    Object.values(plots).some(
      (p) =>
        p?.offset &&
        posedSpots(p.size, p).some(([dx, dz]) =>
          overlaps([p.offset[0] + dx, p.offset[1] + dz], SOIL_RADIUS * (p.scale ?? 1)),
        ),
    )
  )
    return false;
  return !furniture.some((piece) => piece.pos && overlaps([piece.pos[0], piece.pos[2]], 0.5 * (piece.scale ?? 1)));
}
