import { FT } from '../../src/systems/foraging/foragingLaw.js';
import { wearFarmTool } from '../../src/net/farmItems.js';
import { utcDay } from '../../src/net/marksLaw.js';
import { farmDailyRoom, farmDailyStatus, countFarmHarvest } from './farmDaily.js';
import {
  farmProperty,
  farmPose,
  farmPoseOk,
  isGardenSlot,
  nextGardenSlot,
  gardenBuildCost,
  farmBeds,
  farmSpot,
  publicPlants,
  canPlant,
  farmGrowDays,
  farmYield,
  FARM_DAILY_LIMIT,
  farmHasSpot,
} from '../../src/net/farmLaw.js';
import { farmSiteClear, withoutFarmPiece, sameFarmPose } from '../../src/net/farmSite.js';
import { payFromSave } from '../../src/net/realm/realmGoldLaw.js';
import { gardenParcel, gardenParcelClear } from '../../src/net/gardenParcels.js';
import { tendLivestock, livestockParcel } from './homeLivestock.js';
import { LOOSE_ORIGIN } from '../../src/net/bagLaw.js';
import { STORES_MAX, tierOpen, herbXpTier, harvestXp, PROF_XP_MAX } from '../../src/net/professionLaw.js';
import { material as materialOf } from '../../src/net/nodeLaw.js';
import { profOpenFor, trackRow, trackView, storeOf, carriedOf, unbruisedClamp } from './professions.js';
import { firmStatsOf } from './firmament.js';
import { scaleXp, xpPct } from '../../src/net/firmament/firmamentLaw.js';
import { homeMapIdOk, homeBuildingKeyOk } from '../../src/net/homeLaw.js';
import { takePlantingItem } from '../../src/net/farmItems.js';
import { PATRON_COUNTER_MARK } from '../../src/net/patronLaw.js';
import {
  REALM_ID_RE,
  realmActFirst,
  prepareRealmRecord,
  recordMovedOf,
  mustChange,
  dropIfUnnamed,
  dropObjects,
} from './realm.js';

const owner = `map_id = ?1 AND building_key = ?2 AND player = ?3 AND guild_id IS NULL AND deed = 0
  AND EXISTS (SELECT 1 FROM realm_characters WHERE player = ?3 AND id = ?4 AND dead_at IS NULL AND lease IS NOT NULL)`;
const yardVersion = 'COALESCE((SELECT ver FROM home_yard_cell_ver WHERE map_id=?1 AND cell=(?2 >> 8)),0)';
// A newly purchased property's initial crop deadlines are determined by its purchase time.
const statusStamp = "COALESCE(farm_write, 'purchase:' || bought_at)";
const farmReadyAt = (startS, material) => startS + farmGrowDays(material) * 86_400;

export async function tendHomeFarm(ctx, player, body, env, retryClaim = true) {
  const { db, nowS } = ctx;
  const { mapId, buildingKey, character, action, slot, material, revision } = body ?? {};
  if (!homeMapIdOk(mapId) || !homeBuildingKeyOk(buildingKey) || !REALM_ID_RE.test(character))
    return { error: 'bad-home' };
  const sickle = action === 'pick' && body.method === 'sickle';
  const writesRecord = sickle || ['plant', 'skin', 'buy-animal'].includes(action);
  const gardenPayment = action === 'place-garden' || (action === 'move-farm' && body.realm);
  const side = writesRecord || gardenPayment ? await realmActFirst(db, player.id, character, body.realm) : null;
  if (side?.error) return side;
  if (writesRecord && !side?.at) return { error: 'realm-needed' };
  const ids = [mapId, buildingKey, player.id, character];
  const placing = ['place-garden', 'move-farm', 'buy-animal'].includes(action);
  const cachedStatus = action === 'status' && typeof body.stamp === 'string';
  const plotsColumn = cachedStatus
    ? `CASE WHEN ${statusStamp}=?5 THEN NULL ELSE farm_plots END AS farm_plots`
    : 'farm_plots';
  const read = db
    .prepare(
      `SELECT layout, region, bought_at, ${statusStamp} AS stamp, ${plotsColumn}${placing ? ', ' + yardVersion + ' AS yard_ver' : ''} FROM homes WHERE ${owner}`,
    )
    .bind(...ids, ...(cachedStatus ? [body.stamp] : []));
  const home = await read.first();
  if (!home) return { error: 'no-home' };
  if (cachedStatus && home.farm_plots === null)
    return { ok: true, unchanged: true, now: nowS, daily: await farmDailyStatus(ctx, player.id) };
  const profile = farmProperty(mapId, buildingKey, home.layout);
  const plots = JSON.parse(home.farm_plots);
  const beds = farmBeds(profile, plots);
  const bed = beds.find((b) => b.id === slot);
  const stateOf = (b) => ({
    material: b.material,
    ready: b.material ? farmReadyAt(home.bought_at, b.material) : 0,
    revision: 0,
    origin: 'own',
    ...plots[b.id],
  });
  if (action === 'status') {
    const picked = await db
      .prepare('SELECT slot,plant,ready_at FROM home_crop_picks WHERE map_id=? AND building_key=?')
      .bind(mapId, buildingKey)
      .all();
    return {
      ok: true,
      now: nowS,
      stamp: home.stamp,
      beds: beds.map((b) => ({ id: b.id, ...stateOf(b) })),
      picks: picked.results,
      daily: await farmDailyStatus(ctx, player.id),
    };
  }
  if (action === 'skin' || action === 'buy-animal')
    return tendLivestock(ctx, player, body, env, { home, profile, plots, side, ids, owner, yardVersion });
  if (action === 'remove-garden') {
    if (!isGardenSlot(slot) || !plots[slot]?.offset || !sameFarmPose(plots[slot], body.from))
      return { error: 'farm-changed' };
    delete plots[slot];
    try {
      await db.batch([
        db
          .prepare(
            `UPDATE homes SET farm_plots=?5, farm_write=lower(hex(randomblob(16))) WHERE ${owner} AND bought_at=?6 AND farm_plots=?7`,
          )
          .bind(...ids, JSON.stringify(plots), home.bought_at, home.farm_plots),
        mustChange(db),
        db
          .prepare('DELETE FROM home_crop_picks WHERE map_id=? AND building_key=? AND slot=?')
          .bind(mapId, buildingKey, slot),
      ]);
    } catch {
      return { error: 'farm-changed' };
    }
    return { ok: true, plants: publicPlants(plots) };
  }
  if (action === 'move-farm' || action === 'place-garden') {
    const moving = action === 'move-farm';
    const id = moving ? slot : nextGardenSlot(plots);
    const stock = id === 'stock' && Number.isSafeInteger(body.plant) && body.plant >= 0;
    if (!stock && !isGardenSlot(id)) return { error: 'bad-bed' };
    const old = stock ? plots.stock?.[body.plant] : plots[id];
    if (moving && (!old?.offset || !sameFarmPose(old, body.from))) return { error: 'farm-changed' };
    const size = body.size === undefined ? (old?.size ?? 4) : body.size;
    if (!farmPoseOk(body) || (!stock && (body.scale ?? 1) !== 1)) return { error: 'bad-garden-site' };
    const piece = { ...old, ...(stock ? {} : { size }), yaw: body.yaw ?? 0, scale: body.scale ?? 1 };
    const rest = moving ? withoutFarmPiece(plots, id, body.plant) : plots;
    const furniture = await db
      .prepare(
        'SELECT place,model,flat_archive,flat_record FROM home_decor WHERE map_id=? AND building_key=? AND yard=1',
      )
      .bind(mapId, buildingKey)
      .all();
    if (
      (!stock && !gardenParcelClear(await gardenParcel(mapId, buildingKey, home.layout), body.offset, piece)) ||
      !farmSiteClear(
        body.offset,
        piece,
        profile,
        rest,
        furniture.results.map((p) => ({
          ...JSON.parse(p.place),
          model: p.model,
          flat: [p.flat_archive, p.flat_record],
        })),
        stock ? await livestockParcel(mapId, buildingKey, home.layout, body.offset, piece) : null,
      )
    )
      return { error: stock ? 'bad-stock-site' : 'bad-garden-site' };
    const next = { ...old, offset: body.offset };
    delete next.scale;
    delete next.yaw;
    Object.assign(next, farmPose(piece));
    if (!stock) {
      if (!moving) next.gardenId = crypto.randomUUID();
      delete next.size;
      if (size !== 4) next.size = size;
    }
    if (stock) plots.stock[body.plant] = next;
    else plots[id] = next;
    const update = db
      .prepare(
        `UPDATE homes SET farm_plots=?5, farm_write=lower(hex(randomblob(16))) WHERE ${owner} AND bought_at=?6 AND farm_plots=?7 AND ${yardVersion}=?8`,
      )
      .bind(...ids, JSON.stringify(plots), home.bought_at, home.farm_plots, home.yard_ver);
    const cost = stock ? 0 : gardenBuildCost(size, moving ? (old.size ?? 4) : 0);
    if (cost) {
      if (!side?.at) return { error: 'realm-needed' };
      const prep = await prepareRealmRecord(
        ctx,
        player.id,
        side.at,
        (save) => (payFromSave(save, cost, home.region) ? null : 'realm-gold'),
        { outbound: true },
      );
      if ('error' in prep) return prep;
      try {
        await db.batch([...prep.steps, update, mustChange(db)]);
      } catch {
        await dropIfUnnamed(db, ctx.bucket, player.id, character, prep.key);
        return (await recordMovedOf(db, player.id, side.at)) ?? { error: 'farm-changed' };
      }
      await dropObjects(ctx.bucket, [prep.prev]);
      return { ok: true, plants: publicPlants(plots), realm: { seq: prep.seq } };
    }
    const result = await update.run();
    return result.meta.changes ? { ok: true, plants: publicPlants(plots) } : { error: 'farm-changed' };
  }
  if (['plant', 'pick'].includes(action) && isGardenSlot(slot) && !plots[slot]?.offset)
    return { error: 'bad-garden-site' };
  if (!bed || !['plant', 'pick'].includes(action)) return { error: 'bad-bed' };
  const plant = body.plant;
  if (!farmHasSpot(profile, slot, plant, plots)) return { error: 'bad-crop' };
  if (isGardenSlot(slot) && plots[slot].gardenId !== body.gardenId) return { error: 'farm-changed' };
  const old = farmSpot(stateOf(bed), plant);
  if (revision !== old.revision) return { error: 'farm-changed' };
  const stamp = crypto.randomUUID();
  const wrote = 'EXISTS (SELECT 1 FROM homes WHERE map_id=?1 AND building_key=?2 AND farm_write=?3)';
  if (action === 'pick') {
    if (!profOpenFor(player, env)) return { error: 'prof-closed' };
    const { ready, method, act } = body;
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
    const qty = farmYield(track.specs);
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
      AND COALESCE((SELECT SUM(qty) FROM prof_stores WHERE player=?3 AND char_id=?4 AND material=?12),0) <= ?14
      AND ${farmDailyRoom('crop', '?15')}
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
        STORES_MAX - qty,
        utcDay(nowS),
      );
    const args = [mapId, buildingKey, stamp];
    const next = farmReadyAt(nowS, old.material);
    const prep = sickle
      ? await prepareRealmRecord(
          ctx,
          player.id,
          side.at,
          (save) => (wearFarmTool(save, FT.Sickle) ? null : 'farm-tool'),
          { outbound: true },
        )
      : null;
    if (prep?.error) return prep;
    const steps = [
      claim,
      countFarmHarvest(db, 'crop', nowS, mapId, buildingKey, stamp),
      db
        .prepare(
          `INSERT INTO home_crop_picks SELECT ?1,?2,?4,?5,?6 WHERE ${wrote}
        ON CONFLICT(map_id,building_key,slot,plant) DO UPDATE SET ready_at=excluded.ready_at`,
        )
        .bind(...args, slot, plant, next),
      db
        .prepare(
          `INSERT INTO prof_stores(player,char_id,material,origin,qty) SELECT ?4,?5,?6,?7,?8 WHERE ${wrote}
        ON CONFLICT(player,char_id,material,origin) DO UPDATE SET qty=qty+excluded.qty`,
        )
        .bind(...args, player.id, character, old.material, old.origin, qty),
      db
        .prepare(
          `INSERT INTO prof_tracks(player,char_id,profession,xp,farm_xp_tenths,updated_at) SELECT ?4,?5,'herbalism',?6,?7,?8 WHERE ${wrote}
        ON CONFLICT(player,char_id,profession) DO UPDATE SET xp=excluded.xp,farm_xp_tenths=excluded.farm_xp_tenths,updated_at=excluded.updated_at`,
        )
        .bind(...args, player.id, character, track.xp + xp, credit % 10, nowS),
    ];
    // A refused claim must also roll back the tool checkpoint. Keep hand picks
    // inexpensive and let both paths use the same concurrency and capacity checks.
    if (prep) steps.splice(2, 0, mustChange(db), ...prep.steps);
    let result, counted;
    try {
      [result, counted] = await db.batch(steps);
    } catch (error) {
      if (!prep) throw error;
      await dropIfUnnamed(db, ctx.bucket, player.id, side.at.id, prep.key);
      const moved = await recordMovedOf(db, player.id, side.at);
      if (moved) return moved;
    }
    if (!result?.meta.changes) {
      if ((await farmDailyStatus(ctx, player.id)).crop >= FARM_DAILY_LIMIT) return { error: 'farm-crop-limit' };
      const { qty: held } = await db
        .prepare('SELECT COALESCE(SUM(qty),0) AS qty FROM prof_stores WHERE player=? AND char_id=? AND material=?')
        .bind(player.id, character, old.material)
        .first();
      if (held + qty > STORES_MAX) return { error: 'stores-full' };
      // A concurrent pick of a different plant can advance the Herbalism track. Recalculate the award
      // once against that track. The original plant revision and ready time still have to match.
      if (retryClaim) return tendHomeFarm(ctx, player, body, env, false);
      return { error: 'farm-changed' };
    }
    if (prep) await dropObjects(ctx.bucket, [prep.prev]);
    return {
      ok: true,
      ...(prep ? { realm: { seq: prep.seq } } : {}),
      material: old.material,
      qty,
      xp,
      ready: next,
      dailyHarvest: counted.results[0],
      now: nowS,
      track: trackView(await trackRow(db, player.id, character, 'herbalism'), 'herbalism', nowS),
      store: await storeOf(db, player.id, character, old.material),
    };
  }
  if (!canPlant(material) || (body.qty != null && body.qty !== 1)) return { error: 'bad-crop' };
  const counted = await carriedOf(db, player.id, character, material);
  let origin = LOOSE_ORIGIN;
  const prep = await prepareRealmRecord(
    ctx,
    player.id,
    side.at,
    (save) => {
      const item = save?.[body.source]?.[body.index];
      if (!takePlantingItem(save, body)) return 'farm-item-gone';
      if (!item[PATRON_COUNTER_MARK]) origin = ['gold', 'bought', 'own'].find((o) => counted[o] > 0) ?? LOOSE_ORIGIN;
      return null;
    },
    { outbound: true },
  );
  if ('error' in prep) return prep;
  const overrides = (plots[slot] ??= {});
  (overrides.spots ??= {})[plant] = {
    material,
    origin,
    revision: old.revision + 1,
    ready: farmReadyAt(nowS, material),
  };
  try {
    await db.batch([
      ...prep.steps,
      db
        .prepare(
          `UPDATE homes SET farm_plots=?5, farm_write=lower(hex(randomblob(16))) WHERE ${owner} AND bought_at=?6 AND farm_plots=?7`,
        )
        .bind(...ids, JSON.stringify(plots), home.bought_at, home.farm_plots),
      mustChange(db),
      db
        .prepare('DELETE FROM home_crop_picks WHERE map_id=? AND building_key=? AND slot=? AND plant=?')
        .bind(mapId, buildingKey, slot, plant),
      ...(origin === LOOSE_ORIGIN
        ? []
        : [
            db
              .prepare(
                'UPDATE prof_carried SET qty=qty-1 WHERE player=? AND char_id=? AND material=? AND origin=? AND qty>0',
              )
              .bind(player.id, character, material, origin),
            mustChange(db),
            unbruisedClamp(db, { player: player.id, character, materialSql: '?3', guard: '1', binds: [material] }),
          ]),
    ]);
  } catch {
    await dropIfUnnamed(db, ctx.bucket, player.id, character, prep.key);
    return (await recordMovedOf(db, player.id, side.at)) ?? { error: 'farm-changed' };
  }
  await dropObjects(ctx.bucket, [prep.prev]);
  return {
    ok: true,
    plants: publicPlants(plots),
    ready: overrides.spots[plant].ready,
    now: nowS,
    carried: await carriedOf(db, player.id, character, material),
    realm: { seq: prep.seq },
  };
}
