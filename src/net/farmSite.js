import furnitureBounds from './gardenFurniture.json' with { type: 'json' };
import { nearGardenRect, pointsFitLot } from './gardenGround.js';
import { decorDrawnScale } from './decorLaw.js';
import {
  farmRects,
  clearOfFieldPlants,
  farmPoseOk,
  gardenRoom,
  GARDEN_CLEARANCE,
  GARDEN_ACCESS_CLEARANCE,
  meetsGardenClearance,
  posedSpots,
  SOIL_RADIUS,
} from './farmLaw.js';
import { FARM_ANIMALS, livestockRoom } from './farmAnimals.js';

export const sameFarmPose = (a, b) =>
  Array.isArray(b?.offset) &&
  a.gardenId === b.gardenId &&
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
function furnitureNearSpot(piece, x, z, radius) {
  const dx = x - piece.pos[0],
    dz = z - piece.pos[2],
    scale = decorDrawnScale(piece);
  const box = furnitureBounds.models[piece.model];
  if (box) {
    const yaw = ((piece.rot?.[0] ?? 0) * Math.PI) / 180,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    return nearGardenRect((c * dx - s * dz) / scale, (s * dx + c * dz) / scale, box, radius / scale);
  }
  const [archive, record] = piece.flat ?? [];
  return !meetsGardenClearance(Math.hypot(dx, dz), radius + (furnitureBounds.flats[archive]?.[record] ?? 0.5) * scale);
}
export function furnitureClearsFarm(piece, profile, plots) {
  const [x, , z] = piece.pos,
    radius = (piece.scale ?? 1) * 0.5;
  return (
    clearOfFieldPlants(profile, x, z, radius) &&
    livestockRoom([x, z], radius, profile, { stock: plots.stock }) &&
    Object.values(plots).every(
      (b) =>
        !b?.offset ||
        posedSpots(b.size, b).every(
          ([dx, dz]) =>
            !furnitureNearSpot(
              piece,
              b.offset[0] + dx,
              b.offset[1] + dz,
              SOIL_RADIUS * (b.scale ?? 1) + GARDEN_CLEARANCE,
            ),
        ),
    )
  );
}
export function squareFoot(radius) {
  return [
    [-radius, -radius],
    [-radius, radius],
    [radius, radius],
    [radius, -radius],
  ];
}

// Remove the part of the animal's footprint covered by a field or pasture.
function outsideRect([l, t, r, b], field) {
  const x0 = Math.max(l, field[0]),
    z0 = Math.max(t, field[1]);
  const x1 = Math.min(r, field[2]),
    z1 = Math.min(b, field[3]);
  if (x0 >= x1 || z0 >= z1) return [[l, t, r, b]];
  const parts = [];
  if (l < x0) parts.push([l, t, x0, b]);
  if (x1 < r) parts.push([x1, t, r, b]);
  if (t < z0) parts.push([x0, t, x1, z0]);
  if (z1 < b) parts.push([x0, z1, x1, b]);
  return parts;
}
function livestockFitsDeed([x, z], radius, parcel, fields) {
  const foot = [x - radius, z - radius, x + radius, z + radius];
  const inOriginal = ([l, t, r, b]) =>
    parcel &&
    pointsFitLot(
      [
        [l, t],
        [l, b],
        [r, t],
        [r, b],
      ],
      parcel.bounds,
      parcel.turn,
    );
  if (parcel?.solids?.some(([l, t, r, b]) => l < foot[2] && r > foot[0] && t < foot[3] && b > foot[1])) return false;
  if (inOriginal(foot)) return true;
  let uncovered = [foot];
  for (const field of fields ?? []) {
    uncovered = uncovered.flatMap((part) => outsideRect(part, field));
    if (!uncovered.length) return true;
  }
  return uncovered.every(inOriginal);
}
export function farmSiteClear(offset, p, profile, plots, furniture = [], parcel = null) {
  if (!farmPoseOk(p) || !Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return false;
  if (p.species) {
    if (!Object.hasOwn(FARM_ANIMALS, p.species)) return false;
    const radius = FARM_ANIMALS[p.species].radius * (p.scale ?? 1);
    return (
      clearOfFieldPlants(profile, offset[0], offset[1], radius) &&
      livestockRoom(offset, radius, profile, plots, furniture) &&
      livestockFitsDeed(offset, radius, parcel, farmRects(profile))
    );
  }
  return (
    (p.scale ?? 1) === 1 &&
    gardenRoom(offset, Object.values(plots), p.size, p) &&
    posedSpots(p.size, p).every(
      ([dx, dz]) =>
        !furniture.some((piece) =>
          furnitureNearSpot(piece, offset[0] + dx, offset[1] + dz, SOIL_RADIUS + GARDEN_CLEARANCE),
        ) &&
        clearOfFieldPlants(profile, offset[0] + dx, offset[1] + dz, SOIL_RADIUS + GARDEN_ACCESS_CLEARANCE) &&
        livestockRoom([offset[0] + dx, offset[1] + dz], SOIL_RADIUS + GARDEN_ACCESS_CLEARANCE, profile, {
          stock: plots.stock,
        }),
    )
  );
}
