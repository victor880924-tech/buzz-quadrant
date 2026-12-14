// 接收 Muse 排程從 toalpha.tw/news/buzz 讀到的熱門股表格（前 30 檔），
// 存成一份快照。背景：ToAlpha 擋機房 IP 且跨來源 fetch 被 CORS 擋，
// 完整 HTML 送不進來；瀏覽器讀取管道只能拿到表格文字，所以走 rows 模式。
// POST JSON: { updatedAt, windowStart, rows: [{code,name,ind,heat,surge,d1,d5}] }
// heat / d1 / d5 都是小數（0.0871 = 8.71%），surge 是倍數。
import { quadOf } from '../lib/parse.js';
import { getDb, log, expireAt, tpeDay } from '../lib/db.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const key = process.env.INGEST_KEY;
  if (key && req.headers['x-ingest-key'] !== key) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  let db;
  try {
    const { updatedAt, windowStart, rows } = req.body || {};
    if (!updatedAt || !Array.isArray(rows) || rows.length < 20) {
      throw new Error(`資料不完整：updatedAt=${updatedAt} rows=${rows?.length}`);
    }
    const clean = rows
      .filter((r) => r && r.code && r.name && Number.isFinite(r.heat))
      .map((r) => ({
        code: String(r.code),
        name: String(r.name),
        ind: r.ind ? String(r.ind) : null,
        heat: r.heat,
        surge: Number.isFinite(r.surge) ? r.surge : null,
        d1: Number.isFinite(r.d1) ? r.d1 : null,
        d5: Number.isFinite(r.d5) ? r.d5 : null,
        tvx: Number.isFinite(r.tvx) ? r.tvx : null,
      }))
      .sort((a, b) => b.heat - a.heat);
    if (clean.length < 20) throw new Error(`有效檔數太少：${clean.length}`);
    const counts = { coldUp: 0, hotUp: 0, coldDown: 0, hotDown: 0 };
    clean.forEach((r, i) => {
      r.rank = i + 1;
      r.quad = quadOf(r);
      r.in_chart = r.quad != null;
      if (r.in_chart) counts[r.quad]++;
    });

    db = await getDb();
    const at = new Date(updatedAt);
    const exists = await db.collection('snapshots').findOne({ updated_at: at }, { projection: { _id: 1 } });
    if (exists) return res.status(200).json({ status: 'skip', reason: '頁面還沒更新', updatedAt });

    const snap = {
      updated_at: at,
      day: tpeDay(at),
      window_start: windowStart ? new Date(windowStart) : null,
      fetched_at: new Date(),
      expire_at: expireAt(at),
      n_rows: clean.length,
      counts,
      source: 'ingest-rows',
    };
    const { insertedId } = await db.collection('snapshots').insertOne(snap);
    await db.collection('points').insertMany(clean.map((x) => ({
      snapshot_id: insertedId,
      updated_at: at,
      day: snap.day,
      code: x.code, name: x.name, ind: x.ind, rank: x.rank,
      heat: x.heat, surge: x.surge, d5: x.d5, d1: x.d1, tvx: x.tvx,
      in_chart: x.in_chart, quad: x.quad,
    })), { ordered: false });

    await log(db, 'ok', `ingest-rows ${updatedAt} 存了 ${clean.length} 檔；冷漲 ${counts.coldUp}、熱漲 ${counts.hotUp}、冷跌 ${counts.coldDown}、熱跌 ${counts.hotDown}`);
    return res.status(200).json({ status: 'ok', updatedAt, rows: clean.length, counts });
  } catch (e) {
    if (e?.code === 11000) return res.status(200).json({ status: 'skip', reason: '同時有另一次在存' });
    if (db) await log(db, 'error', `ingest-rows ${e.message}`);
    return res.status(500).json({ status: 'error', error: e.message });
  }
}
