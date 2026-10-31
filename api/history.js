// 某一檔最近 N 天(預設 10)每一份的位置
import { getDb } from '../lib/db.js';

export default async function handler(req, res) {
  const code = String(req.query.code || '').trim();
  const days = Math.min(30, Math.max(1, parseInt(req.query.days, 10) || 10));
  if (!/^[0-9A-Za-z]{2,8}$/.test(code)) return res.status(400).json({ error: '代號格式不對' });

  try {
    const db = await getDb();
    const since = new Date(Date.now() - days * 86400e3);
    const points = await db.collection('points').find(
      { code, updated_at: { $gte: since } },
      { projection: { _id: 0, updated_at: 1, name: 1, heat: 1, surge: 1, d5: 1, d1: 1, tvx: 1, rank: 1, in_chart: 1, quad: 1 }, sort: { updated_at: 1 } }
    ).toArray();

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ code, name: points.at(-1)?.name ?? null, points });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
