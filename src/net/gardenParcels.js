// Resolve the original deed against the same town layout used at purchase.
import survey from './gardenParcels.json' with { type: 'json' };
import { BLOCK_M as RMB_SIDE } from '../world/blockHash.js';
import { fabricBackyardOf } from '../world/imperialBackyards.js';
import { homeKeyCell } from './homeListingLaw.js';
import { DOOR_APPROACH_M } from '../world/curatedPlacements.js';
import { GARDEN_CLEARANCE, GARDEN_ACCESS_CLEARANCE, SOIL_RADIUS } from './farmLaw.js';
import { gardenFitsLot, gardenOnGrid, gardenSpotsAt, nearGardenDoor, nearGardenRect } from './gardenGround.js';

const cache = new Map();
async function unpackBlock(encoded) {
  if (encoded.endsWith('.RMB')) return { imperial: encoded };
  const bytes = Uint8Array.from(globalThis.atob(encoded), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
function blockOf(id) {
  if (!survey.blocks[id]) return null;
  if (!cache.has(id)) {
    const reading = unpackBlock(survey.blocks[id]).catch((error) => {
      cache.delete(id);
      throw error;
    });
    if (cache.size >= 96) cache.delete(cache.keys().next().value);
    cache.set(id, reading);
  }
  return cache.get(id);
}
function provinceGrid(map, pack) {
  const page = survey.pages[map >>> 10] ?? '',
    low = map & 1023;
  for (let i = 0; i < page.length; i += 5) {
    if (parseInt(page.slice(i, i + 2), 36) === low)
      return survey.provinceGrids[parseInt(page.slice(i + 2, i + 5), 36)][survey.packs.indexOf(pack)];
  }
  return null;
}
export async function gardenParcel(map, key, layout, site = null) {
  const pack =
    layout
      ?.split('+')
      .map((v) => v.split('@')[0])
      .filter((v) => v === 'beautiful-villages' || v === 'beautiful-cities')
      .sort()
      .join('+') || 'classic';
  const town =
    survey.layouts[pack]?.[map] ?? survey.layouts.classic[map] ?? survey.specialGrids[map] ?? provinceGrid(map, pack);
  const grid = survey.grids[town];
  if (!grid) return null;
  const width = grid[0],
    height = (grid.length - 1) / width;
  const [bx, bz] = homeKeyCell(key),
    record = key & 255;
  function blockAt(i, j) {
    if (i < 0 || j < 0 || i >= width || j >= height) return null;
    const name = grid[1 + j * width + i];
    return blockOf(survey.variants[pack]?.[name] ?? survey.variants.classic[name]);
  }
  const block = await blockAt(bx, bz);
  if (block?.imperial) {
    const yard = fabricBackyardOf(block.imperial, record);
    return yard && { bounds: yard.lot, turn: yard.turn };
  }
  const home = block?.homes[record];
  if (!home) return null;
  const [ox, oz] = home,
    bounds = home.slice(2, 6),
    turn = home[6];
  // Stock can stand in an acquired field beyond the original yard. Read the blocks at its destination.
  const area = site ?? bounds;
  const solids = [],
    doors = [],
    hard = new Map(),
    reach = SOIL_RADIUS + GARDEN_CLEARANCE;
  const overlaps = ([x0, z0, x1, z1], r) =>
    x0 - r < area[2] && z0 - r < area[3] && x1 + r > area[0] && z1 + r > area[1];
  const cells = [];
  // Include one neighbouring block on every side for buildings, props and approaches that cross a seam.
  for (
    let j = Math.max(-bz, Math.floor((oz + area[1]) / RMB_SIDE) - 1);
    j <= Math.min(height - 1 - bz, Math.floor((oz + area[3]) / RMB_SIDE) + 1);
    j++
  )
    for (
      let i = Math.max(-bx, Math.floor((ox + area[0]) / RMB_SIDE) - 1);
      i <= Math.min(width - 1 - bx, Math.floor((ox + area[2]) / RMB_SIDE) + 1);
      i++
    )
      cells.push({ i, j, block: blockAt(bx + i, bz + j) });
  await Promise.all(
    cells.map(async (cell) => {
      const b = await cell.block;
      if (!b?.solids) return;
      const x = cell.i * RMB_SIDE - ox,
        z = cell.j * RMB_SIDE - oz;
      for (const [l, t, r, d] of b.solids) {
        const rect = [x + l, z + t, x + r, z + d];
        if (overlaps(rect, reach)) solids.push(rect);
      }
      for (const [cx, cz, nx, nz, w] of b.doors) {
        if (overlaps([cx + x, cz + z, cx + x, cz + z], DOOR_APPROACH_M + w + SOIL_RADIUS + GARDEN_ACCESS_CLEARANCE))
          doors.push([x + cx, z + cz, nx, nz, w]);
      }
      hard.set(cell.i + ',' + cell.j, b.hard);
    }),
  );
  const blockedTile = (i, j) => {
    const bx = Math.floor(i / 16),
      bz = Math.floor(j / 16);
    return !!(hard.get(bx + ',' + bz)?.[j - bz * 16] & (1 << (i - bx * 16)));
  };
  return { bounds, turn, solids, doors, ox, oz, blockedTile };
}
export function gardenParcelClear(parcel, offset, pose) {
  if (!parcel || !Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return false;
  const spots = gardenSpotsAt(offset, pose);
  if (!gardenFitsLot(spots, parcel.bounds, parcel.turn)) return false;
  if (!parcel.blockedTile) return true;
  return spots.every(
    ([x, z]) =>
      !parcel.solids.some((r) => nearGardenRect(x, z, r)) &&
      !parcel.doors.some((d) => nearGardenDoor(x, z, d)) &&
      gardenOnGrid(x + parcel.ox, z + parcel.oz, RMB_SIDE / 16, parcel.blockedTile),
  );
}
