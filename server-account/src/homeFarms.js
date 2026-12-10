import {
  farmProperty,
  gardenOffsetOk,
  GARDEN_SLOTS,
  farmBeds,
  publicPlants,
  canPlant,
  FARM_GROW_S,
  FARM_YIELD,
  farmPlantCount,
} from '../../src/net/farmLaw.js';
import { STATION_ORIGINS } from '../../src/net/bagLaw.js';
import { STORES_MAX, tierOpen, herbXpTier, harvestXp, PROF_XP_MAX } from '../../src/net/professionLaw.js';
import { material as materialOf } from '../../src/net/nodeLaw.js';
import { profOpenFor, trackRow, trackView, storeOf } from './professions.js';
import { firmStatsOf } from './firmament.js';
import { scaleXp, xpPct } from '../../src/net/firmament/firmamentLaw.js';
import { homeMapIdOk, homeBuildingKeyOk } from '../../src/net/homeLaw.js';
import { REALM_ID_RE } from './realm.js';

const owner = `map_id = ?1 AND building_key = ?2 AND player = ?3 AND guild_id IS NULL AND deed = 0
  AND EXISTS (SELECT 1 FROM realm_characters WHERE player = ?3 AND id = ?4 AND dead_at IS NULL AND lease IS NOT NULL)`;

export async function tendHomeFarm({ db, nowS }, player, body, env, retryClaim = true) {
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
  if (action === 'status') {
    const picked = await db
      .prepare('SELECT slot,plant,ready_at FROM home_crop_picks WHERE map_id=? AND building_key=?')
      .bind(mapId, buildingKey)
      .all();
    return { ok: true, now: nowS, beds: beds.map((b) => ({ id: b.id, ...stateOf(b) })), picks: picked.results };
  }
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
  if (!bed || !['plant', 'pick'].includes(action)) return { error: 'bad-bed' };
  const old = stateOf(bed);
  if (revision !== old.revision) return { error: 'farm-changed' };
  const stamp = crypto.randomUUID();
  const wrote = 'EXISTS (SELECT 1 FROM homes WHERE map_id=?1 AND building_key=?2 AND farm_write=?3)';
  if (action === 'pick') {
    if (!profOpenFor(player, env)) return { error: 'prof-closed' };
    const { plant, ready, method, act } = body;
    if (!Number.isSafeInteger(plant) || plant < 0 || plant >= farmPlantCount(profile, slot))
      return { error: 'bad-crop' };
    const crop = canPlant(old.material) && materialOf(old.material);
    if (!crop) return { error: 'bad-crop' };
    if (method !== (crop.tier === 1 ? 'hand' : 'sickle')) return { error: 'farm-tool' };
    const last = await db
      .prepare('SELECT ready_at FROM home_crop_picks WHERE map_id=? AND building_key=? AND slot=? AND plant=?')
      .bind(mapId, buildingKey, slot, plant)
      .first();
    const due = last?.ready_at ?? old.ready;
    if (due > nowS) return { error: 'farm-growing' };
    // The planting revision and the observed maturity together identify this growth cycle.
    if (ready !== due) return { error: 'farm-changed' };
    const row = await trackRow(db, player.id, character, 'herbalism');
    const track = trackView(row, 'herbalism', nowS);
    if (!tierOpen(track.rank, crop.tier)) return { error: 'prof-rank' };
    const clean =
      crop.tier > 1 && ((act?.clean === true && act?.bruised !== true) || track.specs[100] === 'apothecarys-friend');
    const firm = await firmStatsOf(db, player, env, character);
    const wildXp = scaleXp(harvestXp(herbXpTier(track.rank), track.rank, clean), xpPct(firm, 'herbalism'));
    const credit = (row?.farm_xp_tenths ?? 0) + wildXp;
    const xp = Math.min(PROF_XP_MAX - track.xp, Math.floor(credit / 10));
    const claim = db
      .prepare(
        `UPDATE homes SET farm_write=?5 WHERE ${owner} AND bought_at=?6 AND farm_plots=?7
      AND COALESCE((SELECT ready_at FROM home_crop_picks WHERE map_id=?1 AND building_key=?2 AND slot=?8 AND plant=?9),?10)=?11
      AND COALESCE((SELECT SUM(qty) FROM prof_stores WHERE player=?3 AND char_id=?4 AND material=?12),0) <= ${STORES_MAX - FARM_YIELD}
      AND COALESCE((SELECT xp*10+farm_xp_tenths FROM prof_tracks WHERE player=?3 AND char_id=?4 AND profession='herbalism'),0)=?13`,
      )
      .bind(
        ...ids,
        stamp,
        home.bought_at,
        home.farm_plots,
        slot,
        plant,
        old.ready,
        due,
        old.material,
        track.xp * 10 + (row?.farm_xp_tenths ?? 0),
      );
    const args = [mapId, buildingKey, stamp];
    const next = nowS + FARM_GROW_S;
    const [result] = await db.batch([
      claim,
      db
        .prepare(
          `INSERT INTO home_crop_picks SELECT ?1,?2,?4,?5,?6 WHERE ${wrote}
        ON CONFLICT(map_id,building_key,slot,plant) DO UPDATE SET ready_at=excluded.ready_at`,
        )
        .bind(...args, slot, plant, next),
      db
        .prepare(
          `INSERT INTO prof_stores(player,char_id,material,origin,qty) SELECT ?4,?5,?6,?7,${FARM_YIELD} WHERE ${wrote}
        ON CONFLICT(player,char_id,material,origin) DO UPDATE SET qty=qty+excluded.qty`,
        )
        .bind(...args, player.id, character, old.material, old.origin),
      db
        .prepare(
          `INSERT INTO prof_tracks(player,char_id,profession,xp,farm_xp_tenths,updated_at) SELECT ?4,?5,'herbalism',?6,?7,?8 WHERE ${wrote}
        ON CONFLICT(player,char_id,profession) DO UPDATE SET xp=excluded.xp,farm_xp_tenths=excluded.farm_xp_tenths,updated_at=excluded.updated_at`,
        )
        .bind(...args, player.id, character, track.xp + xp, credit % 10, nowS),
    ]);
    if (!result.meta.changes) {
      const held = (await stock.all()).results
        .filter((r) => r.material === old.material)
        .reduce((sum, r) => sum + r.qty, 0);
      if (held + FARM_YIELD > STORES_MAX) return { error: 'stores-full' };
      // A concurrent pick of a different plant can advance the Herbalism track. Recalculate the award
      // once against that track. The original plant revision and ready time still have to match.
      if (retryClaim) return tendHomeFarm({ db, nowS }, player, body, env, false);
      return { error: 'farm-changed' };
    }
    return {
      ok: true,
      material: old.material,
      qty: FARM_YIELD,
      xp,
      ready: next,
      track: trackView(await trackRow(db, player.id, character, 'herbalism'), 'herbalism', nowS),
      store: await storeOf(db, player.id, character, old.material),
    };
  }
  if (!canPlant(material)) return { error: 'bad-crop' };
  let offset = old.offset;
  if (!old.material && GARDEN_SLOTS.includes(slot)) {
    if (!gardenOffsetOk(body.offset, profile, Object.values(plots))) return { error: 'bad-garden-site' };
    offset = body.offset;
  }
  const rows = (await stock.all()).results;
  const origin = STATION_ORIGINS.find((o) => rows.some((r) => r.material === material && r.origin === o));
  if (!origin) return { error: 'stores-short' };
  plots[slot] = {
    material,
    ready: nowS + FARM_GROW_S,
    revision: old.revision + 1,
    ...(offset ? { offset } : {}),
    planted: true,
    origin,
  };
  const update = db
    .prepare(
      `UPDATE homes SET farm_plots=?5,farm_write=?6 WHERE ${owner} AND farm_plots=?7 AND bought_at=?8
    AND EXISTS (SELECT 1 FROM prof_stores WHERE player=?3 AND char_id=?4 AND material=?9 AND origin=?10 AND qty>0)`,
    )
    .bind(...ids, JSON.stringify(plots), stamp, home.farm_plots, home.bought_at, material, origin);
  const [result] = await db.batch([
    update,
    db
      .prepare(
        `UPDATE prof_stores SET qty=qty-1 WHERE player=?4 AND char_id=?5 AND material=?6 AND origin=?7 AND ${wrote}`,
      )
      .bind(mapId, buildingKey, stamp, player.id, character, material, origin),
    db
      .prepare(`DELETE FROM home_crop_picks WHERE map_id=?1 AND building_key=?2 AND slot=?4 AND ${wrote}`)
      .bind(mapId, buildingKey, stamp, slot),
  ]);
  if (!result.meta.changes) {
    const current = await read.first();
    if (!current) return { error: 'no-home' };
    return { error: current.farm_plots !== home.farm_plots ? 'farm-changed' : 'stores-short' };
  }
  return { ok: true, now: nowS, plants: publicPlants(plots) };
}
