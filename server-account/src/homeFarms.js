import {
  farmProperty,
  gardenOffsetOk,
  GARDEN_SLOTS,
  farmBeds,
  publicPlants,
  canPlant,
  FARM_GROW_S,
  FARM_YIELD,
} from '../../src/net/farmLaw.js';
import { STATION_ORIGINS } from '../../src/net/bagLaw.js';
import { STORES_MAX } from '../../src/net/professionLaw.js';
import { homeMapIdOk, homeBuildingKeyOk } from '../../src/net/homeLaw.js';
import { REALM_ID_RE } from './realm.js';

const owner = `map_id = ?1 AND building_key = ?2 AND player = ?3 AND guild_id IS NULL AND deed = 0
  AND EXISTS (SELECT 1 FROM realm_characters WHERE player = ?3 AND id = ?4 AND dead_at IS NULL AND lease IS NOT NULL)`;

export async function tendHomeFarm({ db, nowS }, player, body) {
  const { mapId, buildingKey, character, action, slot, material, revision } = body ?? {};
  if (!homeMapIdOk(mapId) || !homeBuildingKeyOk(buildingKey) || !REALM_ID_RE.test(character))
    return { error: 'bad-home' };
  const ids = [mapId, buildingKey, player.id, character];
  const read = db.prepare(`SELECT layout, bought_at, farm_plots FROM homes WHERE ${owner}`).bind(...ids);
  const home = await read.first();
  if (!home) return { error: 'no-home' };
  const profile = farmProperty(mapId, buildingKey, home.layout);
  const beds = farmBeds(profile);
  const plots = JSON.parse(home.farm_plots);
  const bed = beds.find((b) => b.id === slot);
  const stateOf = (b) =>
    plots[b.id] ?? {
      material: b.material,
      ready: b.material ? home.bought_at + FARM_GROW_S : 0,
      revision: 0,
      origin: 'own',
    };
  const stock = db
    .prepare('SELECT material, origin, qty FROM prof_stores WHERE player=? AND char_id=? AND qty>0 ORDER BY material')
    .bind(player.id, character);
  if (action === 'read') {
    const { results } = await stock.all();
    const materials = {};
    for (const row of results)
      if (canPlant(row.material)) materials[row.material] = (materials[row.material] ?? 0) + row.qty;
    return {
      ok: true,
      now: nowS,
      materials,
      beds: beds.map((b) => ({ id: b.id, ...stateOf(b) })),
      plants: publicPlants(plots),
    };
  }
  if (!bed || !['plant', 'harvest'].includes(action)) return { error: 'bad-bed' };
  const old = stateOf(bed);
  if (revision !== old.revision) return { error: 'farm-changed' };
  const planting = action === 'plant';
  const key = planting ? material : old.material;
  if (!canPlant(key)) return { error: 'bad-crop' };
  if (!planting && old.ready > nowS) return { error: 'farm-growing' };
  let offset = old.offset;
  if (planting && !old.material && GARDEN_SLOTS.includes(slot)) {
    if (!gardenOffsetOk(body.offset, profile, Object.values(plots))) return { error: 'bad-garden-site' };
    offset = body.offset;
  }
  const stockWhere = 'player=?3 AND char_id=?4 AND material=?9';
  let origin = old.origin;
  if (planting) {
    const rows = (await stock.all()).results;
    origin = STATION_ORIGINS.find((o) => rows.some((r) => r.material === key && r.origin === o));
    if (!origin) return { error: 'stores-short' };
  }
  plots[slot] = {
    material: key,
    ready: nowS + FARM_GROW_S,
    revision: old.revision + 1,
    ...(offset ? { offset } : {}),
    planted: planting || !!old.planted,
    origin,
  };
  const stamp = crypto.randomUUID();
  const guard = planting
    ? `EXISTS (SELECT 1 FROM prof_stores WHERE ${stockWhere} AND origin=?10 AND qty>0)`
    : `COALESCE((SELECT SUM(qty) FROM prof_stores WHERE ${stockWhere}),0) <= ${STORES_MAX - FARM_YIELD}`;
  const args = [...ids, JSON.stringify(plots), stamp, home.farm_plots, home.bought_at, key];
  if (planting) args.push(origin);
  const update = db
    .prepare(
      `UPDATE homes SET farm_plots=?5, farm_write=?6 WHERE ${owner}
    AND farm_plots=?7 AND bought_at=?8 AND ${guard}`,
    )
    .bind(...args);
  const wrote = 'EXISTS (SELECT 1 FROM homes WHERE map_id=?1 AND building_key=?2 AND farm_write=?3)';
  const move = planting
    ? db.prepare(
        `UPDATE prof_stores SET qty=qty-1 WHERE player=?4 AND char_id=?5 AND material=?6 AND origin=?7 AND ${wrote}`,
      )
    : db.prepare(`INSERT INTO prof_stores (player,char_id,material,origin,qty) SELECT ?4,?5,?6,?7,${FARM_YIELD} WHERE ${wrote}
        ON CONFLICT(player,char_id,material,origin) DO UPDATE SET qty=qty+excluded.qty`);
  const [result] = await db.batch([update, move.bind(mapId, buildingKey, stamp, player.id, character, key, origin)]);
  if (!result.meta.changes) {
    const current = await read.first();
    if (!current) return { error: 'no-home' };
    if (current.farm_plots !== home.farm_plots) return { error: 'farm-changed' };
    return { error: planting ? 'stores-short' : 'stores-full' };
  }
  return { ok: true, now: nowS, plants: publicPlants(plots) };
}
