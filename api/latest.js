// 最新一份：每一檔的位置 + 近 10 天各象限天數
import { getDb } from '../lib/db.js';

const ptsProj = { _id: 0, code: 1, name: 1, ind: 1, rank: 1, heat: 1, surge: 1, d5: 1, d1: 1, tvx: 1, in_chart: 1, quad: 1 };

export default async function handler(req, res) {
  try {
    const db = await getDb();
    const S = db.collection('snapshots');
    const P = db.collection('points');

    const snap = await S.findOne({}, { sort: { updated_at: -1 } });
    if (!snap) return res.status(200).json({ snapshot: null, points: [], summary: [] });

    // 最近 10 個有資料的日子，每天取最後一份
    const perDay = await S.aggregate([
      { $sort: { updated_at: -1 } },
      { $group: { _id: '$day', id: { $first: '$_id' } } },
      { $sort: { _id: -1 } },
      { $limit: 10 },
    ]).toArray();
    const dayOf = new Map(perDay.map((d) => [String(d.id), d._id]));

    const [points, dayPts, first, lastLog] = await Promise.all([
      P.find({ snapshot_id: snap._id }, { projection: ptsProj, sort: { rank: 1 } }).toArray(),
      P.find({ snapshot_id: { $in: perDay.map((d) => d.id) } }, { projection: { _id: 0, snapshot_id: 1, code: 1, name: 1, quad: 1, in_chart: 1 } }).toArray(),
      S.findOne({}, { sort: { updated_at: 1 }, projection: { updated_at: 1 } }),
      db.collection('collect_log').findOne({}, { sort: { at: -1 } }),
    ]);

    // 每檔在各象限待了幾天、到今天連續待在左上幾天
    const latestDay = perDay[0]?._id;
    const by = new Map();
    for (const p of dayPts) {
      const day = dayOf.get(String(p.snapshot_id));
      let s = by.get(p.code);
      if (!s) { s = { code: p.code, name: p.name, days: 0, cold_up: 0, hot_up: 0, cold_down: 0, hot_down: 0, byDay: {} }; by.set(p.code, s); }
      s.days++;
      if (p.in_chart && p.quad) {
        s[{ coldUp: 'cold_up', hotUp: 'hot_up', coldDown: 'cold_down', hotDown: 'hot_down' }[p.quad]]++;
        s.byDay[day] = p.quad;
      }
      if (day === latestDay) s.name = p.name;
    }
    const days = perDay.map((d) => d._id); // 新到舊
    const summary = [...by.values()].map((s) => {
      let streak = 0;
      for (const d of days) { if (s.byDay[d] === 'coldUp') streak++; else break; }
      const { byDay, ...rest } = s;
      return { ...rest, streak_cold_up: streak, last_quad: byDay[latestDay] ?? null };
    });

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({
      snapshot: {
        updated_at: snap.updated_at,
        window_start: snap.window_start,
        cold_up: snap.counts.coldUp,
        hot_up: snap.counts.hotUp,
        cold_down: snap.counts.coldDown,
        hot_down: snap.counts.hotDown,
      },
      since: first?.updated_at ?? null,
      nDays: days.length,
      lastLog: lastLog ? { at: lastLog.at, status: lastLog.status, message: lastLog.message } : null,
      points,
      summary,
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
