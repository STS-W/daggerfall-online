import { DECOR_YARD_POS_MAX } from './decorLaw.js';
import {
  farmRects,
  clearOfFieldPlants,
  inField,
  farmPoseOk,
  gardenOffsetOk,
  posedSpots,
  SOIL_RADIUS,
  gardenFoot,
} from './farmLaw.js';
import { FARM_ANIMALS, animalFoot, livestockRoom } from './farmAnimals.js';

export const sameFarmPose = (a, b) =>
  Array.isArray(b?.offset) &&
  a.offset[0] === b.offset[0] &&
  a.offset[1] === b.offset[1] &&
  (b.size === undefined || (a.size ?? 4) === b.size) &&
  (a.yaw ?? 0) === (b.yaw ?? 0) &&
  (a.scale ?? 1) === (b.scale ?? 1);
export function withoutFarmPiece(plots, slot, index) {
  if (slot === 'stock') return { ...plots, stock: plots.stock.filter((_, i) => i !== index) };
  const copy = { ...plots };
  delete copy[slot];
  return copy;
}
export const farmFootprint = (p) =>
  p.species ? animalFoot(FARM_ANIMALS[p.species].radius * (p.scale ?? 1)) : gardenFoot(p.size, p);
export function furnitureClearsFarm(piece, profile, plots) {
  const [x, , z] = piece.pos,
    radius = (piece.scale ?? 1) * 0.5;
  return clearOfFieldPlants(profile, x, z, radius) && livestockRoom([x, z], radius, profile, plots);
}
export function farmSiteClear(offset, p, profile, plots, furniture = []) {
  if (!farmPoseOk(p) || !Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return false;
  if (p.species) {
    if (!Object.hasOwn(FARM_ANIMALS, p.species)) return false;
    const radius = FARM_ANIMALS[p.species].radius * (p.scale ?? 1);
    return (
      clearOfFieldPlants(profile, offset[0], offset[1], radius) &&
      livestockRoom(offset, radius, profile, plots, furniture) &&
      farmFootprint(p).every(([dx, dz]) => {
        const x = offset[0] + dx,
          z = offset[1] + dz;
        return Math.max(Math.abs(x), Math.abs(z)) <= DECOR_YARD_POS_MAX || inField(farmRects(profile), x, z);
      })
    );
  }
  return (
    gardenOffsetOk(offset, profile, Object.values(plots), p.size, p) &&
    posedSpots(p.size, p).every(
      ([dx, dz]) =>
        clearOfFieldPlants(profile, offset[0] + dx, offset[1] + dz, SOIL_RADIUS * (p.scale ?? 1)) &&
        livestockRoom(
          [offset[0] + dx, offset[1] + dz],
          SOIL_RADIUS * (p.scale ?? 1),
          profile,
          { stock: plots.stock },
          furniture,
        ),
    )
  );
}
