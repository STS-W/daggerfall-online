import { FARM_ANIMALS, farmSpecies, livestockAddress } from '../net/farmAnimals.js';
import { herbPicture } from '../world/herbPicture.js';
import { keyTemplate } from '../net/professionLaw.js';
import { homeDecorShownHere } from '../systems/online/homeMute.js';
import { homeClaimLayout } from '../systems/online/onlineHomes.js';
import { SOIL_RADIUS, farmTown, farmHasSpot, canPlant, gardenSlots, posedSpots } from '../net/farmLaw.js';
import { homeKeyCell } from '../net/homeListingLaw.js';
import { makeBuildingKey } from '../systems/talk/talkTopics.js';

export function cropPicture(material) {
  if (!canPlant(material)) return null;
  if (material === 'food:apple') return [213, 1];
  if (material === 'food:orange') return [213, 0];
  if (material === 'food:mushroom') return [504, 23];
  return herbPicture(material === 'reagent:nectar' ? 11 : keyTemplate(material));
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

export function nearbyCrops(entry, feet, tr, radius = BUCKET) {
  const index = entry?.cropTargets;
  if (!index?.size || !feet || !tr) return [];
  const x = feet[0] - tr[0],
    z = feet[2] - tr[2],
    bx = Math.floor(x / BUCKET),
    bz = Math.floor(z / BUCKET);
  const out = [],
    span = Math.ceil(radius / BUCKET);
  for (let u = bx - span; u <= bx + span; u++)
    for (let v = bz - span; v <= bz + span; v++) {
      for (const n of index.get(`${u},${v}`) ?? []) {
        if (Math.hypot(n.x - x, n.z - z) <= radius)
          out.push({ ...n, lift: 0.35, at: () => [n.x + tr[0], n.y + tr[1], n.z + tr[2]] });
      }
    }
  return out;
}

// A sprite's source block and position identify it even when its deed is in another block.
const livestockByTown = new WeakMap();
function livestockByBlock(town) {
  if (livestockByTown.has(town)) return livestockByTown.get(town);
  const blocks = new Map();
  for (const [key, profile] of town) {
    const [x, y] = homeKeyCell(key);
    for (const [species, sources] of Object.entries(profile.sources ?? {})) {
      for (const [i, source] of sources.entries()) {
        const [dx, dy, name, address] = Array.isArray(source) ? source : [0, 0, profile.block, source];
        const cell = (x + dx) * 8 + y + dy;
        if (!blocks.has(cell)) blocks.set(cell, { name, stock: new Map() });
        blocks.get(cell).stock.set(species + ':' + address, { key, plant: profile.numbers?.[species]?.[i] ?? i });
      }
    }
  }
  livestockByTown.set(town, blocks);
  return blocks;
}

export function blockLivestock(map, block, town, index) {
  const source = town && livestockByBlock(town).get(block.x * 8 + block.y);
  if (!source || source.name !== block.blockName) return null;
  const seen = {};
  return (flat, x, y, z) => {
    const species = farmSpecies(flat.archive, flat.record);
    if (!species || flat.factionID) return null;
    const address = livestockAddress(flat.x, flat.z, (seen[species] ??= new Map()));
    const owner = source.stock.get(species + ':' + address);
    return owner ? addTarget(index, map, owner.key, 'animal-' + species, owner.plant, x, y, z, species) : null;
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
  return (flat, x, y, z) => {
    const field = flat.farmPlant != null;
    if (field ? flat.archive !== 301 && !(flat.archive === 511 && flat.record === 22) : flat.archive !== 301)
      return null;
    const slot = field ? 'field' + cell : 'crop' + flat.record;
    const plant = field ? flat.farmPlant : (counts.get(slot) ?? 0);
    if (!field) counts.set(slot, plant + 1);
    for (const owner of field ? fields : (native.get(flat.record) ?? [])) {
      const slot = owner.slot;
      if (!farmHasSpot(owner.farm, slot, plant)) continue;
      const node = addTarget(index, map, owner.key, slot, plant, x, y, z);
      if (node) tag?.(node);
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
    for (const id of gardenSlots(home.plants)) {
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
        if (farm && garden.scale != null && garden.scale !== 1) farm.soilRadius = SOIL_RADIUS * garden.scale;
        if (!pic) continue;
        if (farm) addFlat(pic[0], pic[1], px, py, pz, { farm });
        else addFlat(pic[0], pic[1], px, py, pz);
      }
    }
  }
}
