// Planted crops use the wild herb act. The home service owns their real-time growth cycles.
import { farmSpot, farmYield } from '../net/farmLaw.js';
import { plantingMaterial, takePlantingItem } from '../net/farmItems.js';
import { FT } from '../systems/foraging/foragingLaw.js';
import { foragingToolIn } from '../systems/foraging/foragingInstall.js';
import { material as materialOf } from '../net/nodeLaw.js';
import { tierOpen, TIER_RANKS, STORES_MAX } from '../net/professionLaw.js';
import { materialLabel } from '../systems/professions/profItems.js';
import { herbKind, PATCH_MARK } from './herbHost.js';

export function farmCropKind({
  book,
  nearby,
  yard,
  home,
  character,
  request,
  version,
  planting = null,
  now = Date.now,
}) {
  const herbs = herbKind({ book });
  let cache = null;
  const pending = new Set();
  function ownerState(node) {
    const actor = character();
    const id = `${actor}:${node.map}:${node.bk}`;
    const generation = version();
    if (cache?.id !== id || cache.generation !== generation)
      cache = {
        id,
        generation,
        actor,
        at: -Infinity,
        loading: false,
        beds: new Map(),
        picks: new Map(),
        clock: 0,
        writes: 0,
      };
    const state = cache;
    if (!state.loading && now() - state.at >= 15000) {
      state.loading = true;
      const writes = state.writes;
      Promise.resolve(request(node.map, node.bk, { action: 'status' }))
        .then((answer) => {
          if (state.writes !== writes) return;
          state.at = now();
          if (!answer?.ok) {
            state.beds.clear();
            return;
          }
          state.clock = answer.data.now - now() / 1000;
          state.beds = new Map(answer.data.beds.map((b) => [b.id, b]));
          state.picks = new Map(
            answer.data.picks.map((currentPlan) => [`${currentPlan.slot}:${currentPlan.plant}`, currentPlan.ready_at]),
          );
        })
        .catch(() => {
          state.at = now();
          state.beds.clear();
        })
        .finally(() => {
          state.loading = false;
        });
    }
    return state;
  }
  function place(node) {
    const standing = yard();
    return standing?.mapId === node.map && standing.bk === node.bk;
  }
  const name = (node) => (node.bed?.material ? materialLabel(node.bed.material) : 'Planting soil');
  function plan(node, { entity, rank, specs, tool }) {
    const base = { id: 'pick', harvest: 'herbs', profession: 'herbalism', verb: `Pick ${name(node)}`, ready: false };
    if (tool === FT.Basket) return { ...base, rest: 'Baskets cannot pick planted crops' };
    if (!node.owner) return { ...base, rest: 'Stand in your own yard' };
    if (!node.bed) return { ...base, rest: 'Checking the crop' };
    if (!node.bed.material) return { ...base, verb: 'Empty soil', rest: 'Ready for planting' };
    if (pending.has(node.key)) return { ...base, rest: 'Being gathered' };
    const left = node.due - (now() / 1000 + node.cache.clock);
    if (left > 0) return { ...base, rest: `Growing · ${Math.ceil(left / 3600)} h left` };
    const tier = node.tier;
    if (!tierOpen(rank('herbalism'), tier))
      return { ...base, rest: `Needs Herbalism ${TIER_RANKS[tier - 1]}`, needsRank: TIER_RANKS[tier - 1] };
    if (tier > 1 && !foragingToolIn(entity, FT.Sickle)) return { ...base, rest: 'Needs a Sickle' };
    const qty = farmYield(specs?.('herbalism'));
    if (book.storesWorkable(node.bed.material) + qty > STORES_MAX)
      return { ...base, rest: `Needs room for ${qty} in Stores` };
    return { ...base, ready: true, rest: `Herbalism ${rank('herbalism')}` };
  }
  function openSoil(node, entity) {
    const actor = character(),
      revision = node.bed.revision;
    const here = () =>
      place(node) &&
      character() === actor &&
      home(node.map, node.bk)?.own &&
      cache === node.cache &&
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
    id: 'farm-crop',
    professions: ['herbalism'],
    nodesOf: () => [],
    flatsOf: () => [],
    gone: () => false,
    tools: [FT.Sickle, FT.Basket],
    nodeName: name,
    title: herbs.title,
    cleanNote: herbs.cleanNote,
    where: herbs.where,
    answered: herbs.answered,
    plan,
    rows(node, ctx) {
      const pick = plan(node, ctx);
      if (!planting || !node.owner || !node.bed) return [pick];
      const sow = {
        id: 'plant',
        profession: 'herbalism',
        verb: node.bed.material ? 'Replace plant' : 'Plant an item',
        open: () => openSoil(node, ctx.entity),
      };
      return node.bed.material ? [pick, sow] : [sow];
    },
    marksLoose: true,
    mark: (node) =>
      node.owner && node.bed?.material && node.due <= now() / 1000 + node.cache.clock && !pending.has(node.key)
        ? PATCH_MARK
        : null,
    looseNodesOf({ dungeon }) {
      if (dungeon) return [];
      const models = nearby();
      if (!models.length) return [];
      const standing = yard();
      const parcels = new Map();
      const found = [];
      for (const model of models) {
        const parcelKey = `${model.map}:${model.bk}`;
        if (!parcels.has(parcelKey)) parcels.set(parcelKey, home(model.map, model.bk));
        const parcel = parcels.get(parcelKey);
        if (!parcel || parcel.hall || parcel.deed) continue;
        if (!parcel.own || standing?.mapId !== model.map || standing.bk !== model.bk) {
          found.push({ ...model, owner: false });
          continue;
        }
        const state = ownerState(model);
        const bed = farmSpot(state.beds.get(model.slot), model.plant);
        found.push({
          ...model,
          owner: true,
          cache: state,
          bed,
          tier: materialOf(bed?.material)?.tier ?? 1,
          due: state.picks.get(`${model.slot}:${model.plant}`) ?? bed?.ready,
        });
      }
      return found;
    },
    start(node, chosen, ctx) {
      const currentPlan = plan(node, ctx);
      if (!currentPlan.ready) return { refused: currentPlan.rest };
      if (!place(node)) return { refused: 'Stand in your own yard' };
      const act = herbs.start(node, chosen, ctx);
      if (act.refused) return act;
      const actor = node.cache.actor;
      return {
        ...act,
        material: node.bed.material,
        submit: async (report) => {
          if (
            character() !== actor ||
            pending.has(node.key) ||
            !place(node) ||
            cache !== node.cache ||
            version() !== node.cache.generation
          )
            return { ok: false, error: 'farm-changed' };
          pending.add(node.key);
          try {
            const answer = await request(node.map, node.bk, {
              action: 'pick',
              slot: node.slot,
              plant: node.plant,
              method: act.tool ? 'sickle' : 'hand',
              revision: node.bed.revision,
              ready: node.due,
              act: report,
            });
            if (character() !== actor) return { elsewhere: true };
            node.cache.writes++;
            if (answer?.ok) {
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
