import { utcDay } from '../../src/net/marksLaw.js';
import { farmDailyRoom, farmDailyStatus, countFarmHarvest } from './farmDaily.js';
import {
  FARM_ANIMALS,
  ANIMAL_REGROW_S,
  LIVESTOCK_PRICE,
  animalAt,
  livestockYield,
  wearFarmKnife,
} from '../../src/net/farmAnimals.js';
import { gardenParcel } from '../../src/net/gardenParcels.js';
import { farmSiteClear } from '../../src/net/farmSite.js';
import { farmPose, farmPoseOk, publicPlants, FARM_DAILY_LIMIT } from '../../src/net/farmLaw.js';
import { DECOR_YARD_CAP } from '../../src/net/decorLaw.js';
import { payFromSave } from '../../src/net/realm/realmGoldLaw.js';
import { STORES_MAX, PROF_XP_MAX, harvestXp } from '../../src/net/professionLaw.js';
import { scaleXp, xpPct } from '../../src/net/firmament/firmamentLaw.js';
import { profOpenFor, trackRow, trackView, storeOf } from './professions.js';
import { firmStatsOf } from './firmament.js';
import { prepareRealmRecord, mustChange, recordMovedOf, dropObjects, dropIfUnnamed } from './realm.js';

export async function livestockParcel(map, key, layout, offset, pose) {
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite)) return null;
  const [x, z] = offset,
    radius = FARM_ANIMALS[pose.species].radius * (pose.scale ?? 1);
  return gardenParcel(map, key, layout, [x - radius, z - radius, x + radius, z + radius]);
}

export async function tendLivestock(ctx, player, body, env, { home, profile, plots, side, ids, owner, yardVersion }) {
  const { db, nowS } = ctx;
  const { character, slot, plant } = body;
  const [map, key] = ids;
  const buy = body.action === 'buy-animal';
  const species = buy ? body.species : animalAt(profile, plots, slot, plant);
  if (!Object.hasOwn(FARM_ANIMALS, species)) return { error: 'bad-animal' };
  const animal = FARM_ANIMALS[species];
  const update = (set, guard = '') =>
    db.prepare(`UPDATE homes SET ${set} WHERE ${owner} AND bought_at=?6 AND farm_plots=?7 ${guard}`);
  let steps, response, changeSave;
  if (buy) {
    if (!farmPoseOk(body)) return { error: 'bad-stock-site' };
    const offset = body.offset;
    if ((plots.stock?.length ?? 0) >= DECOR_YARD_CAP) return { error: 'stock-full' };
    const furniture = await db
      .prepare('SELECT place FROM home_decor WHERE map_id=? AND building_key=? AND yard=1')
      .bind(map, key)
      .all();
    if (
      !farmSiteClear(
        offset,
        { species, scale: body.scale, yaw: body.yaw },
        profile,
        plots,
        furniture.results.map((p) => JSON.parse(p.place)),
        await livestockParcel(map, key, home.layout, offset, body),
      )
    )
      return { error: 'bad-stock-site' };
    (plots.stock ??= []).push({ species, offset, ...farmPose(body) });
    steps = [
      update('farm_plots=?5, farm_write=lower(hex(randomblob(16)))', 'AND ' + yardVersion + '=?8').bind(
        ...ids,
        JSON.stringify(plots),
        home.bought_at,
        home.farm_plots,
        home.yard_ver,
      ),
      mustChange(db),
    ];
    changeSave = (save) => (payFromSave(save, LIVESTOCK_PRICE, home.region) ? null : 'realm-gold');
    response = { plants: publicPlants(plots) };
  } else {
    if (!profOpenFor(player, env)) return { error: 'prof-closed' };
    const location = [map, key, slot, plant];
    const due =
      (
        await db
          .prepare('SELECT ready_at FROM home_crop_picks WHERE map_id=? AND building_key=? AND slot=? AND plant=?')
          .bind(...location)
          .first()
      )?.ready_at ?? 0;
    if (due > nowS) return { error: 'animal-resting' };
    if (body.ready !== due) return { error: 'farm-changed' };
    const row = await trackRow(db, player.id, character, 'hunting');
    const track = trackView(row, 'hunting', nowS);
    const firm = await firmStatsOf(db, player, env, character);
    const clean = body.act?.clean === true && body.act?.torn !== true;
    const credit = (row?.farm_xp_tenths ?? 0) + scaleXp(harvestXp(1, track.rank, clean), xpPct(firm, 'hunting'));
    const xp = Math.min(PROF_XP_MAX - track.xp, Math.floor(credit / 10));
    const ready = nowS + ANIMAL_REGROW_S;
    const stamp = crypto.randomUUID();
    steps = [
      update('farm_write=?5', 'AND ' + farmDailyRoom('livestock', '?8')).bind(
        ...ids,
        stamp,
        home.bought_at,
        home.farm_plots,
        utcDay(nowS),
      ),
      mustChange(db),
      db
        .prepare(
          `INSERT INTO home_crop_picks VALUES(?,?,?,?,?) ON CONFLICT(map_id,building_key,slot,plant)
        DO UPDATE SET ready_at=excluded.ready_at WHERE ready_at=?`,
        )
        .bind(...location, ready, due),
      mustChange(db),
    ];
    const goods = livestockYield(species, track.specs);
    for (const { material: good, qty } of goods) {
      const held = await storeOf(db, player.id, character, good);
      if (held.own + held.bought + (held.gold ?? 0) + (held.loose ?? 0) + qty > STORES_MAX)
        return { error: 'stores-full' };
      steps.push(
        db
          .prepare(
            `INSERT INTO prof_stores(player,char_id,material,origin,qty)
        SELECT ?1,?2,?3,'own',?5 WHERE (SELECT COALESCE(SUM(qty),0) FROM prof_stores WHERE player=?1 AND char_id=?2 AND material=?3) <= ?4-?5
        ON CONFLICT(player,char_id,material,origin) DO UPDATE SET qty=qty+excluded.qty`,
          )
          .bind(player.id, character, good, STORES_MAX, qty),
        mustChange(db),
      );
    }
    steps.push(
      db
        .prepare(
          `INSERT INTO prof_tracks(player,char_id,profession,xp,farm_xp_tenths,updated_at) VALUES(?,?,'hunting',?,?,?)
      ON CONFLICT(player,char_id,profession) DO UPDATE SET xp=excluded.xp,farm_xp_tenths=excluded.farm_xp_tenths,updated_at=excluded.updated_at
      WHERE xp=? AND farm_xp_tenths=?`,
        )
        .bind(player.id, character, track.xp + xp, credit % 10, nowS, track.xp, row?.farm_xp_tenths ?? 0),
      mustChange(db),
    );
    steps.push(countFarmHarvest(db, 'livestock', nowS, map, key, stamp));
    changeSave = (save) => (wearFarmKnife(save) ? null : 'farm-knife');
    response = {
      ready,
      now: nowS,
      xp,
      material: animal.goods[0],
      qty: goods[0].qty,
      goods,
      ...(goods[1] ? { extra: goods[1].material, extraQty: goods[1].qty } : {}),
    };
  }
  const prep = await prepareRealmRecord(ctx, player.id, side.at, changeSave, { outbound: true });
  if ('error' in prep) return prep;
  try {
    const results = await db.batch([...prep.steps, ...steps]);
    if (!buy) response.dailyHarvest = results.at(-1).results[0];
  } catch {
    await dropIfUnnamed(db, ctx.bucket, player.id, character, prep.key);
    const moved = await recordMovedOf(db, player.id, side.at);
    if (moved) return moved;
    if (!buy && (await farmDailyStatus(ctx, player.id)).livestock >= FARM_DAILY_LIMIT)
      return { error: 'farm-livestock-limit' };
    return { error: 'farm-changed' };
  }
  await dropObjects(ctx.bucket, [prep.prev]);
  if (!buy) {
    response.track = trackView(await trackRow(db, player.id, character, 'hunting'), 'hunting', nowS);
    response.stores = await Promise.all(animal.goods.map((g) => storeOf(db, player.id, character, g)));
    [response.store, response.extraStore] = response.stores;
  }
  return { ok: true, ...response, realm: { seq: prep.seq } };
}
