import { templateByIndex } from '../systems/item/itemTemplates.js';
import { homeDecorShownHere } from '../systems/online/homeMute.js';
import { homeClaimLayout } from '../systems/online/onlineHomes.js';
import { farmTown, canPlant, GARDEN_SLOTS, GARDEN_FOOT } from '../net/farmLaw.js';
import { makeBuildingKey } from '../systems/talk/talkTopics.js';

export function cropPicture(material) {
  if (!canPlant(material)) return null;
  if (material === 'food:apple') return [213, 1];
  if (material === 'food:orange') return [213, 0];
  if (material === 'food:mushroom') return [504, 23];
  const herb = templateByIndex(Number(material.split(':')[1]));
  return herb ? [herb.worldTextureArchive, herb.worldTextureRecord] : null;
}

function plantedPicture(plants, slot, plant) {
  const bed = plants[slot];
  return cropPicture(typeof bed === 'string' ? bed : (bed?.spots?.[plant] ?? bed?.material));
}

export function plantSignature(homes, map) {
  const planted = [];
  for (const [key, h] of homes ?? [])
    if (h.plants && Object.keys(h.plants).length && homeDecorShownHere(h, map)) planted.push([key, h.plants]);
  return JSON.stringify(planted);
}

// The same pass that draws a plant records its target in pixel-local metres.
const BUCKET = 8;
function addTarget(index, map, bk, slot, plant, x, y, z) {
  if (!index) return;
  const bucket = `${Math.floor(x / BUCKET)},${Math.floor(z / BUCKET)}`;
  if (!index.has(bucket)) index.set(bucket, []);
  index.get(bucket).push({ map, bk, slot, plant, x, y, z, key: `crop:${map}:${bk}:${slot}:${plant}` });
}

export function nearbyCrops(entry, feet, tr) {
  const index = entry?.cropTargets;
  if (!index?.size || !feet || !tr) return [];
  const x = feet[0] - tr[0],
    z = feet[2] - tr[2],
    bx = Math.floor(x / BUCKET),
    bz = Math.floor(z / BUCKET);
  const out = [];
  for (let u = bx - 1; u <= bx + 1; u++)
    for (let v = bz - 1; v <= bz + 1; v++) {
      for (const n of index.get(`${u},${v}`) ?? []) {
        if (Math.hypot(n.x - x, n.z - z) <= BUCKET)
          out.push({ ...n, lift: 0.35, at: () => [n.x + tr[0], n.y + tr[1], n.z + tr[2]] });
      }
    }
  return out;
}

export function blockCrops(map, homes, block, town, index = null) {
  if (!index && !homes?.size) return null;
  const parcels = town ?? farmTown(map, homeClaimLayout(map));
  const cell = block.x * 8 + block.y;
  for (const [key, farm] of parcels ?? []) {
    const home = homes?.get(key);
    const plants = home?.plants && homeDecorShownHere(home, map) ? home.plants : {};
    const record = farm.block.endsWith('00.RMB') ? 6 : 0;
    if (block.blockName === farm.block && makeBuildingKey(block.x, block.y, record) === key) {
      const count = new Map();
      return (flat, x, y, z, n) => {
        if (flat.archive !== 301 || (n != null && n >= block.dfBlock.rmbBlock.miscFlatObjectRecords.length))
          return null;
        const slot = `crop${flat.record}`,
          plant = count.get(slot) ?? 0;
        count.set(slot, plant + 1);
        addTarget(index, map, key, slot, plant, x, y, z);
        return plantedPicture(plants, slot, plant);
      };
    }
    if (/^FARM[AB]A1[0-3]\.RMB$/.test(block.blockName) && farm.fields.includes(cell)) {
      const slot = `field${cell}`;
      return (flat, x, y, z, n) => {
        if (flat.archive !== 301 && !(flat.archive === 511 && flat.record === 22)) return null;
        // The surveyed field blocks contain only crop prefabs. Their grid order survives seasonal art changes.
        const plant = n == null ? null : n - block.dfBlock.rmbBlock.miscFlatObjectRecords.length;
        if (plant != null) addTarget(index, map, key, slot, plant, x, y, z);
        return plantedPicture(plants, slot, plant);
      };
    }
  }
  return null;
}

export function drawGardenBeds(frames, homes, map, lotOfFrame, addFlat, index = null) {
  for (const [key, home] of homes ?? []) {
    if (!home.plants || !homeDecorShownHere(home, map)) continue;
    const frame = frames.get(key);
    if (!frame) continue;
    for (const id of GARDEN_SLOTS) {
      const garden = home.plants[id];
      if (!garden?.offset) continue;
      const lot = lotOfFrame(frame);
      if (!lot || !Array.isArray(garden.offset)) continue;
      const [x, z] = garden.offset;
      for (const [plant, [dx, dz]] of GARDEN_FOOT.entries()) {
        const px = frame.at[0] + x + dx,
          py = frame.at[1] + lot.y,
          pz = frame.at[2] + z + dz;
        const pic = plantedPicture(home.plants, id, plant) ?? [511, 22]; // Daggerfall’s field stubble marks prepared soil.
        addFlat(pic[0], pic[1], px, py, pz);
        addTarget(index, map, key, id, plant, px, py, pz);
      }
    }
  }
}
