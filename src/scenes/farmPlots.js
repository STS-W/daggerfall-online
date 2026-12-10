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

export function plantSignature(homes, map) {
  const planted = [];
  for (const [key, h] of homes ?? [])
    if (h.plants && Object.keys(h.plants).length && homeDecorShownHere(h, map)) planted.push([key, h.plants]);
  return JSON.stringify(planted);
}

export function blockCrops(map, homes, block, town) {
  if (!homes?.size) return null;
  const parcels = town ?? farmTown(map, homeClaimLayout(map));
  const cell = block.x * 8 + block.y;
  for (const [key, farm] of parcels ?? []) {
    const home = homes.get(key);
    if (!home?.plants || !homeDecorShownHere(home, map)) continue;
    const record = farm.block.endsWith('00.RMB') ? 6 : 0;
    if (block.blockName === farm.block && makeBuildingKey(block.x, block.y, record) === key)
      return (flat) => (flat.archive === 301 ? cropPicture(home.plants[`crop${flat.record}`]) : null);
    if (/^FARM[AB]A1[0-3]\.RMB$/.test(block.blockName) && farm.fields.includes(cell)) {
      const picture = cropPicture(home.plants[`field${cell}`]);
      return (flat) => (flat.archive === 301 || (flat.archive === 511 && flat.record === 22) ? picture : null);
    }
  }
  return null;
}

export function drawGardenBeds(frames, homes, map, lotOfFrame, addFlat) {
  for (const [key, home] of homes ?? []) {
    if (!home.plants || !homeDecorShownHere(home, map)) continue;
    const frame = frames.get(key);
    if (!frame) continue;
    for (const id of GARDEN_SLOTS) {
      const garden = home.plants[id];
      const pic = cropPicture(garden?.material);
      if (!pic) continue;
      const lot = lotOfFrame(frame);
      if (!lot || !Array.isArray(garden.offset)) continue;
      const [x, z] = garden.offset;
      for (const [dx, dz] of GARDEN_FOOT)
        addFlat(pic[0], pic[1], frame.at[0] + x + dx, frame.at[1] + lot.y, frame.at[2] + z + dz);
    }
  }
}
