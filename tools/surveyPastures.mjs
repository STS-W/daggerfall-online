// Assign authored livestock and the ground connecting them to a nearby home.
import { collectBlockFlats } from '../src/world/rmbFlats.js';
import { layoutRmbBlock } from '../src/world/rmbLayout.js';
import { RMB_SIDE } from '../src/world/locationLayout.js';
import { RMB_TILE_SIDE } from '../src/world/locationEntrance.js';
import { onPathTile } from '../src/player/exteriorSurface.js';
import { pastureOwner } from './farmFieldOwnership.mjs';
import { DEFAULT_ACTIVATION_DISTANCE } from '../src/player/activate.js';
import { collectExteriorNpcs } from '../src/characters/exteriorNpcs.js';
import { isStandFlat } from '../src/world/standFlats.js';
import { farmSpecies, livestockAddress } from '../src/net/farmAnimals.js';
import { makeBuildingKey } from '../src/systems/talk/talkTopics.js';
import { hull2 } from '../src/poi/uv/uvMesh.js';
import { WALL_MODELS } from '../src/world/townWalls.js';
import { CITY_WALL_PIECE } from '../src/world/townStandIns.js';
import { surveyYardAnimals } from './surveyYardAnimals.mjs';

const round = (v) => Math.round(v * 100) / 100;
const shift = (r, x, z) => [r[0] + x, r[1] + z, r[2] + x, r[3] + z];
// Classic timber rails, posts and gates, plus the town packs' corner wall section.
const boundaries = new Set([41206, 41207, 41208, 41209, 41901, ...Object.values(WALL_MODELS), 447, CITY_WALL_PIECE]);
const rectMeets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const PASTURE_TILE = RMB_TILE_SIDE / 2;

// Split a shared tile between neighbouring animals until every part has one deed.
function divideHoofTile(stock, rect) {
  if (stock.every((a) => a.house === stock[0].house)) {
    for (const a of stock) a.hoofRect = rect;
    return;
  }
  const spread = (axis) => Math.max(...stock.map((a) => a[axis])) - Math.min(...stock.map((a) => a[axis]));
  const axis = spread('x') >= spread('z') ? 'x' : 'z';
  const index = axis === 'x' ? 0 : 1;
  stock.sort((a, b) => a[axis] - b[axis]);
  const middle = (stock[0][axis] + stock.at(-1)[axis]) / 2;
  const i = stock.findIndex((a) => a[axis] > middle);
  const cut = (stock[i - 1][axis] + stock[i][axis]) / 2;
  const left = rect.slice(),
    right = rect.slice();
  left[index + 2] = right[index] = cut;
  divideHoofTile(stock.slice(0, i), left);
  divideHoofTile(stock.slice(i), right);
}

// A pasture spans the herd and its approach. Rasterize it in half tiles and merge adjoining runs.
function pastureGround(house, herd, houses, barriers, hoofCells, reachLimit) {
  const S = PASTURE_TILE;

  const reach = DEFAULT_ACTIVATION_DISTANCE;
  const points = herd.flatMap((a) => [
    [a.x, a.z],
    [a.ax, a.az],
  ]);
  const ring = hull2(
    points.flatMap(([x, z]) => [
      [x - reach, z - reach],
      [x + reach, z - reach],
      [x + reach, z + reach],
      [x - reach, z + reach],
    ]),
  );
  const bounds = [
    Math.min(...ring.map((p) => p[0])),
    Math.min(...ring.map((p) => p[1])),
    Math.max(...ring.map((p) => p[0])),
    Math.max(...ring.map((p) => p[1])),
  ];
  // The furthest corner sets an upper bound on the distance a competing house can win.
  const [hx, hz] = house.rects[0];
  const radius =
    Math.min(
      reachLimit,
      Math.hypot(
        Math.max(Math.abs(bounds[0] - hx), Math.abs(bounds[2] - hx)),
        Math.max(Math.abs(bounds[1] - hz), Math.abs(bounds[3] - hz)),
      ),
    ) + S;
  const region = [bounds[0] - radius, bounds[1] - radius, bounds[2] + radius, bounds[3] + radius];
  houses = [house, ...houses.filter((h) => h !== house && rectMeets(region, h.box))];
  barriers = barriers.filter((w) => rectMeets(region, w.rect));
  const near = barriers.filter((w) => rectMeets(bounds, w.rect));
  const edge = [];
  let previous = new Map();
  for (let iz = Math.floor(bounds[1] / S); iz <= Math.floor(bounds[3] / S); iz++) {
    const z = (iz + 0.5) * S,
      xs = [];
    for (const [i, p] of ring.entries()) {
      const q = ring[(i + 1) % ring.length];
      if (p[1] > z !== q[1] > z) xs.push(p[0] + ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]));
    }
    const next = new Map();
    if (xs.length) {
      let run;
      for (let ix = Math.ceil(Math.min(...xs) / S - 0.5); ix <= Math.floor(Math.max(...xs) / S - 0.5); ix++) {
        const rect = [ix * S, iz * S, (ix + 1) * S, (iz + 1) * S];
        if (
          hoofCells.has(ix + ',' + iz) ||
          near.some((w) => rectMeets(rect, w.rect)) ||
          pastureOwner((ix + 0.5) * S, z, houses, barriers, reachLimit)?.house !== house
        ) {
          run = null;
          continue;
        }
        if (run) run[2] = rect[2];
        else {
          run = rect;
          next.set(ix, run);
        }
      }
    }
    for (const [start, r] of next) {
      const old = previous.get(start);
      if (old && old[2] === r[2]) {
        old[3] = r[3];
        next.set(start, old);
      } else edge.push(r);
    }
    previous = next;
  }
  // Occupied tiles have a single shared partition for the entire town. This also
  // retains the interaction point of a sheep standing just beside a fence.
  for (const a of herd) {
    const r = a.hoofRect.slice();
    for (const { rect: b } of near) {
      if (!rectMeets(r, b)) continue;
      const gaps = [b[0] - a.x, b[1] - a.z, a.x - b[2], a.z - b[3]];
      const side = gaps.indexOf(Math.max(...gaps));
      if (gaps[side] < 0) continue;
      if (side < 2) r[side + 2] = Math.min(r[side + 2], b[side]);
      else r[side - 2] = Math.max(r[side - 2], b[side]);
    }
    edge.push(r);
  }
  return edge;
}

export function surveyPastures(blocks, arch, enhanced, footprint) {
  const legacy = surveyYardAnimals(blocks, arch),
    parcels = new Map();
  function read(name) {
    if (parcels.has(name)) return parcels.get(name);
    const df = blocks.getBlockByName(name),
      stock = [],
      barriers = [];
    if (df?.rmbBlock) {
      const flats = collectBlockFlats(df, 0);
      const npcs = new Set(collectExteriorNpcs(flats)),
        seen = {};
      for (const f of flats) {
        const species = farmSpecies(f.archive, f.record);
        if (!species || npcs.has(f) || f.editor || isStandFlat(f.archive, f.record)) continue;
        const address = livestockAddress(f.x, f.z, (seen[species] ??= new Map()));
        stock.push({ x: f.x, z: f.z, species, address });
      }
      const { groundTiles, models } = layoutRmbBlock(df, { enhanced });
      for (const [z, row] of groundTiles.entries())
        for (const [x, t] of row.entries())
          if (t.record === 0 || onPathTile(t.record))
            barriers.push({
              rect: [x * RMB_TILE_SIDE, z * RMB_TILE_SIDE, (x + 1) * RMB_TILE_SIDE, (z + 1) * RMB_TILE_SIDE],
            });
      for (const m of models) {
        const id = m.modelIdNum;
        if (m.recordIndex == null && !boundaries.has(id)) continue;
        for (const rect of footprint(m)) barriers.push({ record: m.recordIndex, rect });
      }
    }
    const data = { stock, barriers };
    parcels.set(name, data);
    return data;
  }

  function assign(cells, candidates, additions, reach) {
    const groups = new Map(),
      barriers = [],
      houses = candidates.map((h) => {
        const rects = h.rects.map((r) => shift(r, h.originX, h.originZ));
        const box = [
          Math.min(...rects.map((r) => r[0])),
          Math.min(...rects.map((r) => r[1])),
          Math.max(...rects.map((r) => r[2])),
          Math.max(...rects.map((r) => r[3])),
        ];
        return { ...h, owner: h, rects, box };
      });
    const hoofCells = new Map();
    const byKey = new Map(houses.map((h) => [h.key, h]));
    for (const c of cells) {
      for (const w of read(c.name).barriers)
        barriers.push({
          owner: w.record == null ? null : byKey.get(makeBuildingKey(c.x, c.y, w.record)),
          rect: shift(w.rect, c.x * RMB_SIDE, c.y * RMB_SIDE),
        });
    }
    for (const c of cells) {
      const stock = read(c.name).stock;
      if (!stock.length) continue;
      const minX = (c.x - 1) * RMB_SIDE,
        minZ = (c.y - 1) * RMB_SIDE,
        maxX = (c.x + 2) * RMB_SIDE,
        maxZ = (c.y + 2) * RMB_SIDE;
      const isolated = reach > RMB_SIDE;
      const nearby = isolated ? houses : houses.filter((h) => Math.abs(h.x - c.x) <= 1 && Math.abs(h.y - c.y) <= 1);
      const walls = isolated ? barriers : barriers.filter((w) => rectMeets([minX, minZ, maxX, maxZ], w.rect));
      for (const f of stock) {
        const x = c.x * RMB_SIDE + f.x,
          z = c.y * RMB_SIDE + f.z;
        // Walk the historic search range to preserve saved harvest numbers after the cutoff.
        const result = pastureOwner(x, z, nearby, walls, Math.max(reach, RMB_SIDE));
        if (!result) continue;
        const { house, ax, az } = result;
        if (!groups.has(house)) groups.set(house, []);
        const distance = Math.hypot(x - ax, z - az);
        const additional = distance > RMB_SIDE || Math.abs(house.x - c.x) > 1 || Math.abs(house.y - c.y) > 1;
        const a = { ...f, x, z, ax, az, additional, house, c, localX: f.x, localZ: f.z };
        groups.get(house).push(a);
        if (distance > reach) continue;
        const key = Math.floor(x / PASTURE_TILE) + ',' + Math.floor(z / PASTURE_TILE);
        if (!hoofCells.has(key)) hoofCells.set(key, []);
        hoofCells.get(key).push(a);
      }
    }
    for (const [key, stock] of hoofCells) {
      const [x, z] = key.split(',').map((v) => Number(v) * PASTURE_TILE);
      divideHoofTile(stock, [x, z, x + PASTURE_TILE, z + PASTURE_TILE]);
    }
    for (const [h, historical] of groups) {
      const herd = historical.filter((a) => a.hoofRect);
      if (!herd.length) continue;
      const minX = Math.min(h.x, ...herd.map((a) => a.c.x)) - 1,
        maxX = Math.max(h.x, ...herd.map((a) => a.c.x)) + 2;
      const minZ = Math.min(h.y, ...herd.map((a) => a.c.y)) - 1,
        maxZ = Math.max(h.y, ...herd.map((a) => a.c.y)) + 2;
      const region = [minX * RMB_SIDE, minZ * RMB_SIDE, maxX * RMB_SIDE, maxZ * RMB_SIDE];
      const ground = pastureGround(
        h,
        herd,
        houses.filter((b) => b.x >= minX && b.x < maxX && b.y >= minZ && b.y < maxZ),
        barriers.filter((w) => rectMeets(region, w.rect)),
        hoofCells,
        reach,
      );
      const a = additions.get(h.owner) ?? { bounds: [], slots: new Map() };
      additions.set(h.owner, a);
      const ox = h.originX + h.at[0],
        oz = h.originZ + h.at[2];
      a.cropBounds = a.bounds.length;
      a.bounds.push(...ground.map((r) => shift(r, -ox, -oz).map(round)));
      const old = legacy(h.name).find((b) => b.record === h.record)?.animals ?? {};
      const animals = {},
        sources = {},
        numbers = {};
      const reserved = {};
      for (const f of historical.sort((a, b) => Number(a.additional) - Number(b.additional))) {
        const sp = f.species;
        const position = [
          round((f.c.x - h.x) * RMB_SIDE + f.localX - h.at[0]),
          round((f.c.y - h.y) * RMB_SIDE + f.localZ - h.at[2]),
        ];
        const same = f.c.x === h.x && f.c.y === h.y;
        const n = (reserved[sp] ??= []);
        const oldIndex = same
          ? (old[sp]?.findIndex(([x, z], i) => x === position[0] && z === position[1] && !n.includes(i)) ?? -1)
          : -1;
        const next = oldIndex >= 0 ? oldIndex : Math.max((old[sp]?.length ?? 0) - 1, ...n) + 1;
        n.push(next);
        if (!f.hoofRect) continue;
        (numbers[sp] ??= []).push(next);
        (animals[sp] ??= []).push(position);
        (sources[sp] ??= []).push(same ? f.address : [f.c.x - h.x, f.c.y - h.y, f.c.name, f.address]);
      }
      for (const sp of Object.keys(numbers)) if (numbers[sp].every((n, i) => n === i)) delete numbers[sp];
      a.stock = { animals, sources, ...(Object.keys(numbers).length ? { numbers } : {}) };
    }
  }
  return { has: (name) => read(name).stock.length > 0, assign };
}
