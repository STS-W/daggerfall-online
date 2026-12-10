import { FARM_ANIMALS, farmSpecies } from '../net/farmAnimals.js';
import { templateByIndex } from '../systems/item/itemTemplates.js';
import { homeDecorShownHere } from '../systems/online/homeMute.js';
import { homeClaimLayout } from '../systems/online/onlineHomes.js';
import { farmTown, farmHasSpot, canPlant, GARDEN_SLOTS, posedSpots } from '../net/farmLaw.js';
import { makeBuildingKey } from '../systems/talk/talkTopics.js';

export function cropPicture(material) {
  if (!canPlant(material)) return null;
  if (material === 'food:apple') return [213, 1];
  if (material === 'food:orange') return [213, 0];
  if (material === 'food:mushroom') return [504, 23];
  const herb = templateByIndex(material === 'reagent:nectar' ? 11 : Number(material.split(':')[1]));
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
function addTarget(index, map, bk, slot, plant, x, y, z, species = null) {
  if (!index) return;
  const bucket = `${Math.floor(x / BUCKET)},${Math.floor(z / BUCKET)}`;
  if (!index.has(bucket)) index.set(bucket, []);
  const node = {
    map,
    bk,
    slot,
    plant,
    x,
    y,
    z,
    ...(species ? { species } : {}),
    key: `crop:${map}:${bk}:${slot}:${plant}`,
  };
  index.get(bucket).push(node);
  return node;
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

export function blockLivestock(map, block, town, index) {
  const stock = [],
    counts = {};
  for (const [key, farm] of town ?? []) {
    const record = farm.record ?? (farm.block.endsWith('00.RMB') ? 6 : 0);
    if (farm.block === block.blockName && makeBuildingKey(block.x, block.y, record) === key && farm.animals)
      stock.push([key, farm]);
  }
  if (!stock.length) return null;
  return (flat, x, y, z) => {
    const species = farmSpecies(flat.archive, flat.record);
    if (!species) return null;
    const address = Math.round(flat.x * 100) + ',' + Math.round(flat.z * 100);
    const ordinal = counts[species] ?? 0;
    counts[species] = ordinal + 1;
    for (const [key, farm] of stock) {
      const plant = farm.addresses ? (farm.addresses[species]?.indexOf(address) ?? -1) : ordinal;
      if (plant >= 0 && plant < (farm.animals[species]?.length ?? 0))
        return addTarget(index, map, key, 'animal-' + species, plant, x, y, z, species);
    }
    return null;
  };
}

export function blockCrops(map, homes, block, town, index = null, tag = null) {
  if (!index && !homes?.size) return null;
  const parcels = town ?? farmTown(map, homeClaimLayout(map));
  const cell = block.x * 8 + block.y,
    native = new Map(),
    fields = [],
    counts = new Map();
  for (const [key, farm] of parcels ?? []) {
    const home = homes?.get(key),
      plants = home?.plants && homeDecorShownHere(home, map) ? home.plants : {};
    const owner = { key, farm, plants };
    const record = farm.record ?? (farm.block.endsWith('00.RMB') ? 6 : 0);
    const addNative = (r, slot) => {
      if (!native.has(r)) native.set(r, []);
      native.get(r).push({ ...owner, slot });
    };
    if (block.blockName === farm.block && makeBuildingKey(block.x, block.y, record) === key)
      for (const r of farm.crops) addNative(r, 'crop' + r);
    for (const slot of farm.patches ?? [])
      if (slot.startsWith('plot' + cell + '_')) addNative(Number(slot.split('_')[1]), slot);
    if (farm.fields.includes(cell)) fields.push({ ...owner, slot: 'field' + cell });
  }
  if (!native.size && !fields.length) return null;
  return (flat, x, y, z, n) => {
    const field =
      flat.farmPlant != null || (fields.length > 0 && !native.size && /^FARM[AB]A1[0-3]\.RMB$/.test(block.blockName));
    if (field ? flat.archive !== 301 && !(flat.archive === 511 && flat.record === 22) : flat.archive !== 301)
      return null;
    const prefix = n == null ? 0 : block.dfBlock.rmbBlock.miscFlatObjectRecords.length;
    const slot = field ? 'field' + cell : 'crop' + flat.record;
    const plant = field ? (flat.farmPlant ?? (n == null ? null : n - prefix)) : (counts.get(slot) ?? 0);
    if (!field) counts.set(slot, plant + 1);
    for (const owner of field ? fields : (native.get(flat.record) ?? [])) {
      const slot = owner.slot;
      if (plant != null && !farmHasSpot(owner.farm, slot, plant)) continue;
      if (plant != null) {
        const node = addTarget(index, map, owner.key, slot, plant, x, y, z);
        if (node) tag?.(node);
      }
      return plantedPicture(owner.plants, slot, plant);
    }
    return null;
  };
}

export function drawGardenBeds(frames, homes, map, lotOfFrame, addFlat, index = null, mound = null, ground = null) {
  for (const [key, home] of homes ?? []) {
    if (!home.plants || !homeDecorShownHere(home, map)) continue;
    const frame = frames.get(key);
    if (!frame) continue;
    const lot = lotOfFrame(frame);
    if (!lot) continue;
    for (const [plant, animal] of (home.plants.stock ?? []).entries()) {
      const info = FARM_ANIMALS[animal.species];
      if (!info) continue;
      const x = frame.at[0] + animal.offset[0],
        z = frame.at[2] + animal.offset[1],
        y = ground?.(x, z) ?? frame.at[1] + lot.y;
      const farm = addTarget(index, map, key, 'stock', plant, x, y, z, animal.species) ?? {
        bk: key,
        slot: 'stock',
        plant,
        species: animal.species,
      };
      Object.assign(farm, { scale: animal.scale ?? 1, mirror: Math.abs(animal.yaw ?? 0) > 90 });
      addFlat(info.picture[0], info.picture[1], x, y, z, { farm });
    }
    for (const id of GARDEN_SLOTS) {
      const garden = home.plants[id];
      if (!garden?.offset) continue;
      if (!Array.isArray(garden.offset)) continue;
      const [x, z] = garden.offset;
      for (const [plant, [dx, dz]] of posedSpots(garden.size, garden).entries()) {
        const px = frame.at[0] + x + dx,
          pz = frame.at[2] + z + dz,
          py = ground?.(px, pz) ?? frame.at[1] + lot.y;
        if (garden.scale && garden.scale !== 1) mound?.(px, py, pz, garden.scale);
        else mound?.(px, py, pz);
        const pic = plantedPicture(home.plants, id, plant);
        const farm = addTarget(index, map, key, id, plant, px, py, pz);
        if (!pic) continue;
        if (farm) addFlat(pic[0], pic[1], px, py, pz, { farm });
        else addFlat(pic[0], pic[1], px, py, pz);
      }
    }
  }
}
