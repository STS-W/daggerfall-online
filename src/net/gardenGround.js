// Each spot of a placed bed must fit on soil and leave room to walk past the objects around it.
import { DOOR_APPROACH_M } from '../world/curatedPlacements.js';
import { GARDEN_CLEARANCE, GARDEN_ACCESS_CLEARANCE, meetsGardenClearance, posedSpots, SOIL_RADIUS } from './farmLaw.js';

export const gardenSoilTile = (record) => [1, 2, 10, 11, 12, 51].includes(record);
export function gardenSpotsAt(offset, pose) {
  return posedSpots(pose.size, pose).map(([dx, dz]) => [offset[0] + dx, offset[1] + dz]);
}
export function nearGardenRect(x, z, rect, radius = SOIL_RADIUS + GARDEN_CLEARANCE) {
  const [l, t, r, b] = rect;
  return !meetsGardenClearance(Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - z, 0, z - b)), radius);
}

// Door jambs and their outward normal define a corridor even for a rotated building.
export function gardenDoor(corners, normal) {
  if (!corners || !normal) return null;
  const { a, b } = corners;
  const length = Math.hypot(normal[0], normal[2]);
  if (!length) return null;
  return [
    (a[0] + b[0]) / 2,
    (a[2] + b[2]) / 2,
    normal[0] / length,
    normal[2] / length,
    Math.hypot(a[0] - b[0], a[2] - b[2]) / 2,
  ];
}
export function nearGardenDoor(x, z, [cx, cz, nx, nz, halfWidth]) {
  const dx = x - cx,
    dz = z - cz;
  return nearGardenRect(
    dx * nz - dz * nx,
    dx * nx + dz * nz,
    [-halfWidth, 0, halfWidth, DOOR_APPROACH_M],
    SOIL_RADIUS + GARDEN_ACCESS_CLEARANCE,
  );
}
export function pointsFitLot(spots, bounds, turn = 0, radius = 0) {
  const c = Math.cos(turn),
    s = Math.sin(turn);
  return (
    spots.length > 0 &&
    spots.every(([x, z]) => {
      const u = x * c + z * s,
        v = z * c - x * s;
      return u - radius >= bounds[0] && v - radius >= bounds[1] && u + radius <= bounds[2] && v + radius <= bounds[3];
    })
  );
}

export const gardenFitsLot = (spots, bounds, turn = 0) => pointsFitLot(spots, bounds, turn, SOIL_RADIUS);

// Test all grid cells covered by a mound, including the neighbouring tile when its edge crosses a kerb.
export function gardenOnGrid(x, z, side, blocked) {
  for (let j = Math.floor((z - SOIL_RADIUS) / side); j <= Math.floor((z + SOIL_RADIUS) / side); j++)
    for (let i = Math.floor((x - SOIL_RADIUS) / side); i <= Math.floor((x + SOIL_RADIUS) / side); i++)
      if (blocked(i, j) && nearGardenRect(x, z, [i * side, j * side, (i + 1) * side, (j + 1) * side], SOIL_RADIUS))
        return false;
  return true;
}
