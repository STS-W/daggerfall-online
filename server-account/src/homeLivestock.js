import {
  FARM_ANIMALS,
  ANIMAL_REGROW_S,
  LIVESTOCK_PRICE,
  animalAt,
  animalFoot,
  wearFarmKnife,
  livestockRoom,
} from '../../src/net/farmAnimals.js';
import { farmRects, inField, publicPlants } from '../../src/net/farmLaw.js';
import { DECOR_YARD_CAP, DECOR_YARD_POS_MAX } from '../../src/net/decorLaw.js';
import { payFromSave } from '../../src/net/realm/realmGoldLaw.js';
import { STORES_MAX, PROF_XP_MAX, harvestXp } from '../../src/net/professionLaw.js';
import { scaleXp, xpPct } from '../../src/net/firmament/firmamentLaw.js';
import { profOpenFor, trackRow, trackView, storeOf } from './professions.js';
import { firmStatsOf } from './firmament.js';
import { prepareRealmRecord, mustChange, recordMovedOf, dropObjects, dropIfUnnamed } from './realm.js';

export async function tendLivestock(ctx, player, body, env, { home, profile, plots, side, ids, owner }) {
  const { db, nowS } = ctx;
  const { character, slot, plant } = body;
  const [map, key] = ids;
  const buy = body.action === 'buy-animal';
  const species = buy ? body.species : animalAt(profile, plots, slot, plant);
  if (!Object.hasOwn(FARM_ANIMALS, species)) return { error: 'bad-animal' };
  const animal = FARM_ANIMALS[species];
  const update = (set) => db.prepare(`UPDATE homes SET ${set}=?5 WHERE ${owner} AND bought_at=?6 AND farm_plots=?7`);
  let steps, response, changeSave;
  if (buy) {
    const offset = body.offset,
      radius = animal.radius;
    if ((plots.stock?.length ?? 0) >= DECOR_YARD_CAP) return { error: 'stock-full' };
    const furniture = await db
      .prepare('SELECT place FROM home_decor WHERE map_id=? AND building_key=? AND yard=1')
      .bind(map, key)
      .all();
    if (
      !livestockRoom(
        offset,
        radius,
        profile,
        plots,
        furniture.results.map((p) => JSON.parse(p.place)),
      ) ||
      animalFoot(radius).some(([dx, dz]) => {
        const x = offset[0] + dx,
          z = offset[1] + dz;
        return Math.max(Math.abs(x), Math.abs(z)) > DECOR_YARD_POS_MAX && !inField(farmRects(profile), x, z);
      })
    )
      return { error: 'bad-stock-site' };
    (plots.stock ??= []).push({ species, offset });
    steps = [update('farm_plots').bind(...ids, JSON.stringify(plots), home.bought_at, home.farm_plots), mustChange(db)];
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
    steps = [
      update('farm_write').bind(...ids, crypto.randomUUID(), home.bought_at, home.farm_plots),
      mustChange(db),
      db
        .prepare(
          `INSERT INTO home_crop_picks VALUES(?,?,?,?,?) ON CONFLICT(map_id,building_key,slot,plant)
        DO UPDATE SET ready_at=excluded.ready_at WHERE ready_at=?`,
        )
        .bind(...location, ready, due),
      mustChange(db),
    ];
    for (const good of animal.goods) {
      const held = await storeOf(db, player.id, character, good);
      if (held.own + held.bought + (held.gold ?? 0) + (held.loose ?? 0) >= STORES_MAX) return { error: 'stores-full' };
      steps.push(
        db
          .prepare(
            `INSERT INTO prof_stores(player,char_id,material,origin,qty)
        SELECT ?1,?2,?3,'own',1 WHERE (SELECT COALESCE(SUM(qty),0) FROM prof_stores WHERE player=?1 AND char_id=?2 AND material=?3) < ?4
        ON CONFLICT(player,char_id,material,origin) DO UPDATE SET qty=qty+1`,
          )
          .bind(player.id, character, good, STORES_MAX),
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
    changeSave = (save) => (wearFarmKnife(save) ? null : 'farm-knife');
    response = {
      ready,
      now: nowS,
      xp,
      material: animal.goods[0],
      qty: 1,
      ...(animal.goods[1] ? { extra: animal.goods[1], extraQty: 1 } : {}),
    };
  }
  const prep = await prepareRealmRecord(ctx, player.id, side.at, changeSave, { outbound: true });
  if ('error' in prep) return prep;
  try {
    await db.batch([...prep.steps, ...steps]);
  } catch {
    await dropIfUnnamed(db, ctx.bucket, player.id, character, prep.key);
    return (await recordMovedOf(db, player.id, side.at)) ?? { error: 'farm-changed' };
  }
  await dropObjects(ctx.bucket, [prep.prev]);
  if (!buy) {
    response.track = trackView(await trackRow(db, player.id, character, 'hunting'), 'hunting', nowS);
    response.store = await storeOf(db, player.id, character, animal.goods[0]);
    if (animal.goods[1]) response.extraStore = await storeOf(db, player.id, character, animal.goods[1]);
  }
  return { ok: true, ...response, realm: { seq: prep.seq } };
}
