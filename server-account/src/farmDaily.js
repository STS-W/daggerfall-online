import { FARM_DAILY_LIMIT } from '../../src/net/farmLaw.js';
import { utcDay } from '../../src/net/marksLaw.js';

export async function farmDailyStatus({ db, nowS }, player) {
  const day = utcDay(nowS);
  const { results } = await db
    .prepare('SELECT kind, harvests FROM farm_daily_harvests WHERE player=? AND day=?')
    .bind(player, day)
    .all();
  return { day, crop: 0, livestock: 0, ...Object.fromEntries(results.map((r) => [r.kind, r.harvests])) };
}

// The claim and the counter write run in the same transaction. A late request from yesterday cannot reopen yesterday's allowance.
export const farmDailyRoom = (kind, dayParam) => `NOT EXISTS (
  SELECT 1 FROM farm_daily_harvests WHERE player=?3 AND kind='${kind}'
  AND (day>${dayParam} OR (day=${dayParam} AND harvests>=${FARM_DAILY_LIMIT})))`;

export function countFarmHarvest(db, kind, nowS, map, key, stamp) {
  return db
    .prepare(
      `INSERT INTO farm_daily_harvests(player,kind,day,harvests)
    SELECT player,?4,?5,1 FROM homes WHERE map_id=?1 AND building_key=?2 AND farm_write=?3
    ON CONFLICT(player,kind) DO UPDATE SET day=excluded.day,
      harvests=CASE WHEN day=excluded.day THEN harvests+1 ELSE 1 END
    RETURNING day,harvests`,
    )
    .bind(map, key, stamp, kind, utcDay(nowS));
}
