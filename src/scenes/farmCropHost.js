import { t } from '../systems/textManager.js';
// Planted crops use the wild herb act. The home service owns their real-time growth cycles.
import { farmKnife, wearFarmKnife, FARM_ANIMALS, livestockYield } from '../net/farmAnimals.js';
import { BODY_MARK, BODY_REACH, KNIFE_HAND, startSkinningTrace } from './huntHost.js';
import { SKINNING_KNIFE } from '../net/professionLaw.js';
import { farmSpot, farmYield, FARM_DAILY_LIMIT } from '../net/farmLaw.js';
import { farmTool, wearFarmTool, plantingMaterial, takePlantingItem } from '../net/farmItems.js';
import { FT } from '../systems/foraging/foragingLaw.js';
import { material as materialOf } from '../net/nodeLaw.js';
import { tierOpen, TIER_RANKS, STORES_MAX } from '../net/professionLaw.js';
import { materialLabel } from '../systems/professions/profItems.js';
import { herbKind, PATCH_MARK } from './herbHost.js';

export function farmKinds(deps) {
  const status = farmStatus(deps);
  return [farmCropKind(deps, status), farmCropKind({ ...deps, livestock: true }, status)];
}

function farmStatus({ character, request, version, now = Date.now }) {
  const states = new Map();
  const limits = new Map();
  function recordLimit(actor, kind, day) {
    limits.set(kind, { actor, day });
  }
  let lastTown, lastActor, lastVersion;

  function ownerState(node) {
    const actor = character();
    const id = `${actor}:${node.map}:${node.bk}`;
    const generation = version();
    if (node.map !== lastTown || actor !== lastActor || generation !== lastVersion) {
      states.clear();
      lastTown = node.map;
      lastActor = actor;
      lastVersion = generation;
    }
    if (!states.has(id))
      states.set(id, {
        id,
        generation,
        actor,
        at: -Infinity,
        loading: false,
        loaded: false,
        stamp: null,
        beds: new Map(),
        picks: new Map(),
        clock: 0,
        writes: 0,
      });
    const state = states.get(id);
    if (!state.loading && now() - state.at >= 15000) {
      state.loading = true;
      const writes = state.writes;
      Promise.resolve(request(node.map, node.bk, { action: 'status', ...(state.stamp && { stamp: state.stamp }) }))
        .then((answer) => {
          if (states.get(id) !== state || state.writes !== writes) return;
          state.at = now();
          if (!answer?.ok) {
            state.loaded = false;
            state.stamp = null;
            state.beds.clear();
            return;
          }
          const data = answer.data;
          for (const kind of ['crop', 'livestock']) {
            if (data.daily?.[kind] >= FARM_DAILY_LIMIT) recordLimit(actor, kind, data.daily.day);
          }
          state.clock = data.now - now() / 1000;
          if (!data.unchanged) {
            state.beds = new Map(data.beds.map((b) => [b.id, b]));
            state.picks = new Map(data.picks.map((p) => [p.slot + ':' + p.plant, p.ready_at]));
            state.stamp = data.stamp;
          }
          state.loaded = true;
        })
        .catch(() => {
          if (states.get(id) !== state || state.writes !== writes) return;
          state.at = now();
          state.loaded = false;
          state.stamp = null;
          state.beds.clear();
        })
        .finally(() => {
          state.loading = false;
        });
    }
    return state;
  }
  return { states, ownerState, limits, recordLimit };
}

export function farmCropKind(deps, status = farmStatus(deps)) {
  const {
    book,
    nearby,
    yard,
    home,
    character,
    request,
    version,
    planting = null,
    now = Date.now,
    livestock = false,
  } = deps;
  const { states, ownerState, limits, recordLimit } = status;
  const herbs = herbKind({ book });
  const kind = livestock ? 'livestock' : 'crop';
  const pending = new Set();
  function place(node) {
    const standing = yard(node);
    return standing?.mapId === node.map && standing.bk === node.bk;
  }
  const name = (node) =>
    node.species
      ? FARM_ANIMALS[node.species].name
      : node.bed?.material
        ? materialLabel(node.bed.material)
        : t('farm.soil', 'Planting soil');
  function plan(node, { entity, rank, specs, tool }) {
    const limit = limits.get(kind);
    const limited =
      node.owner &&
      limit &&
      limit.actor === character() &&
      limit.day === Math.floor((now() / 1000 + node.cache.clock) / 86400);
    if (node.species) {
      const animal = FARM_ANIMALS[node.species];
      const base = {
        id: 'skin',
        harvest: 'hide',
        profession: 'hunting',
        verb: t('farm.skin', 'Skin {animal}', { animal: animal.name }),
        ready: false,
      };
      if (!node.owner) return { ...base, rest: t('farm.ownYard', 'Stand in your own yard') };
      if (limited)
        return { ...base, rest: t('farm.livestockLimit', 'Daily livestock limit reached. Resets at midnight UTC.') };
      if (!farmKnife(entity)) return { ...base, rest: t('farm.knife', 'Needs a Skinning Knife') };
      if (!node.cache.loaded) return { ...base, rest: t('farm.checkingStock', 'Checking livestock') };
      if (pending.has(node.key) || node.due > now() / 1000 + node.cache.clock)
        return { ...base, rest: t('farm.animalGone', 'Animal unavailable') };
      if (
        livestockYield(node.species, specs?.('hunting')).some(
          ({ material, qty }) => book.storesWorkable(material) + qty > STORES_MAX,
        )
      )
        return { ...base, rest: t('farm.room', 'Needs room in Stores') };
      return { ...base, ready: true, rest: t('farm.hunting', 'Hunting {rank}', { rank: rank('hunting') }) };
    }
    const base = {
      id: 'pick',
      harvest: 'herbs',
      profession: 'herbalism',
      verb: t('farm.pick', 'Pick {plant}', { plant: name(node) }),
      ready: false,
    };
    if (tool === FT.Basket) return { ...base, rest: t('farm.basket', 'Baskets cannot pick planted crops') };
    if (!node.owner) return { ...base, rest: t('farm.ownYard', 'Stand in your own yard') };
    if (!node.bed) return { ...base, rest: t('farm.checkingCrop', 'Checking the crop') };
    if (!node.bed.material)
      return { ...base, verb: t('farm.empty', 'Empty soil'), rest: t('farm.ready', 'Ready for planting') };
    if (limited) return { ...base, rest: t('farm.cropLimit', 'Daily crop limit reached. Resets at midnight UTC.') };
    if (pending.has(node.key)) return { ...base, rest: t('farm.gathering', 'Being gathered') };
    const left = node.due - (now() / 1000 + node.cache.clock);
    if (left > 0)
      return { ...base, rest: t('farm.growing', 'Growing · {hours} h left', { hours: Math.ceil(left / 3600) }) };
    const tier = node.tier;
    if (!tierOpen(rank('herbalism'), tier))
      return {
        ...base,
        rest: t('farm.rankNeeded', 'Needs Herbalism {rank}', { rank: TIER_RANKS[tier - 1] }),
        needsRank: TIER_RANKS[tier - 1],
      };
    if (tier > 1 && (!planting || !farmTool(entity, FT.Sickle)))
      return { ...base, rest: t('farm.sickle', 'Needs a Sickle') };
    const qty = farmYield(specs?.('herbalism'));
    if (book.storesWorkable(node.bed.material) + qty > STORES_MAX)
      return { ...base, rest: t('farm.roomNeeded', 'Needs room for {qty} in Stores', { qty }) };
    return { ...base, ready: true, rest: t('farm.herbalism', 'Herbalism {rank}', { rank: rank('herbalism') }) };
  }
  function openSoil(node, entity) {
    const actor = character(),
      revision = node.bed.revision;
    const here = () =>
      place(node) &&
      character() === actor &&
      home(node.map, node.bk)?.own &&
      states.get(node.cache.id) === node.cache &&
      version() === node.cache.generation;
    if (!here()) return;
    planting.open({
      pack: () => entity,
      current: node.bed.material,
      place: async (choice) => {
        if (!here()) return { ok: false, error: 'farm-changed' };
        const { source, index, item, material } = choice;
        if (entity[source]?.[index] !== item || plantingMaterial(item) !== material)
          return { ok: false, error: 'farm-item-gone' };
        const result = await planting.act({
          reserve: () => takePlantingItem(entity, choice),
          call: (realm) =>
            request(node.map, node.bk, {
              action: 'plant',
              slot: node.slot,
              plant: node.plant,
              revision,
              ...(node.gardenId && { gardenId: node.gardenId }),
              source,
              index,
              material,
              realm,
            }),
          needsAnswer: true,
        });
        if (result?.ok && character() === actor) book.applyFarmResult(actor, result.data);
        if (!result?.ok) node.cache.at = -Infinity;
        return result;
      },
    });
  }
  return {
    id: livestock ? 'farm-animal' : 'farm-crop',
    professions: [livestock ? 'hunting' : 'herbalism'],
    nodesOf: () => [],
    flatsOf: () => [],
    gone: () => false,
    tools: livestock ? [SKINNING_KNIFE.templateIndex] : [FT.Sickle, FT.Basket],
    nodeName: name,
    title: livestock ? () => 'Hunter' : herbs.title,
    cleanNote: livestock ? () => t('farm.cleanCut', ' (a clean cut)') : herbs.cleanNote,
    where: herbs.where,
    answered: herbs.answered,
    plan,
    rows(node, ctx) {
      const pick = plan(node, ctx);
      if (livestock || !planting || !node.owner || !node.bed) return [pick];
      const sow = {
        id: 'plant',
        profession: 'herbalism',
        verb: node.bed.material ? t('farm.replace', 'Replace plant') : t('farm.plantItem', 'Plant an item'),
        open: () => openSoil(node, ctx.entity),
      };
      return node.bed.material ? [pick, sow] : [sow];
    },
    marksLoose: true,
    mark: (node) =>
      node.owner &&
      node.cache.loaded &&
      (node.species || node.bed?.material) &&
      node.due <= now() / 1000 + node.cache.clock &&
      !pending.has(node.key)
        ? node.species
          ? BODY_MARK
          : PATCH_MARK
        : null,
    looseNodesOf({ dungeon, entity }) {
      if (dungeon || (livestock && (!planting || !farmKnife(entity)))) return [];
      const models = nearby();
      if (!models.length) return [];
      const parcels = new Map();
      const found = [];
      for (const model of models) {
        if (livestock !== !!model.species) continue;
        const parcelKey = `${model.map}:${model.bk}`;
        if (!parcels.has(parcelKey))
          parcels.set(parcelKey, { parcel: home(model.map, model.bk), inside: place(model) });
        const { parcel, inside } = parcels.get(parcelKey);
        if (!parcel || parcel.hall || parcel.deed) continue;
        if (!parcel.own || !inside) {
          if (!livestock) found.push({ ...model, owner: false });
          continue;
        }
        const state = ownerState(model);
        if (livestock) {
          const due = state.picks.get(model.slot + ':' + model.plant) ?? 0;
          if (due <= now() / 1000 + state.clock)
            found.push({ ...model, owner: true, cache: state, due, reach: BODY_REACH });
          continue;
        }
        const plot = state.beds.get(model.slot);
        const bed = farmSpot(plot, model.plant);
        found.push({
          ...model,
          owner: true,
          cache: state,
          bed,
          gardenId: plot?.gardenId,
          tier: materialOf(bed?.material)?.tier ?? 1,
          due: state.picks.get(`${model.slot}:${model.plant}`) ?? bed?.ready,
        });
      }
      return found;
    },
    start(node, chosen, ctx) {
      const currentPlan = plan(node, ctx);
      if (!currentPlan.ready) return { refused: currentPlan.rest };
      if (!place(node)) return { refused: t('farm.ownYard', 'Stand in your own yard') };
      const act = livestock ? startSkinningTrace(1, chosen.harvest, ctx) : herbs.start(node, chosen, ctx);
      if (act.refused) return act;
      const actor = node.cache.actor;
      return {
        ...act,
        ...(livestock ? { tool: null, hand: () => KNIFE_HAND } : {}),
        material: livestock ? FARM_ANIMALS[node.species].goods[0] : node.bed.material,
        submit: async (report) => {
          if (
            character() !== actor ||
            pending.has(node.key) ||
            !place(node) ||
            states.get(node.cache.id) !== node.cache ||
            version() !== node.cache.generation
          )
            return { ok: false, error: 'farm-changed' };
          pending.add(node.key);
          try {
            const body = livestock
              ? { action: 'skin', slot: node.slot, plant: node.plant, ready: node.due, act: report }
              : {
                  action: 'pick',
                  slot: node.slot,
                  plant: node.plant,
                  method: act.tool ? 'sickle' : 'hand',
                  ready: node.due,
                  revision: node.bed.revision,
                  ...(node.gardenId && { gardenId: node.gardenId }),
                  act: report,
                };
            const answer =
              livestock || act.tool
                ? await planting.act({
                    reserve: () => (livestock ? wearFarmKnife(ctx.entity) : wearFarmTool(ctx.entity, FT.Sickle)),
                    call: (realm) => request(node.map, node.bk, { ...body, realm }),
                    needsAnswer: true,
                  })
                : await request(node.map, node.bk, body);
            if (character() !== actor) return { elsewhere: true };
            node.cache.writes++;
            if (answer?.ok) {
              if (answer.data.dailyHarvest?.harvests >= FARM_DAILY_LIMIT) {
                recordLimit(actor, kind, answer.data.dailyHarvest.day);
              }
              node.cache.picks.set(`${node.slot}:${node.plant}`, answer.data.ready);
              book.applyFarmResult(actor, answer.data);
            } else node.cache.at = -Infinity;
            return answer;
          } catch (e) {
            node.cache.at = -Infinity;
            throw e;
          } finally {
            pending.delete(node.key);
          }
        },
      };
    },
  };
}
