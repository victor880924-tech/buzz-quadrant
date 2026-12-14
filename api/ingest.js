// 接收外部餵入的 toalpha.tw/news/buzz 頁面 HTML，解析後存一份快照。
// 背景：ToAlpha 擋機房 IP，Vercel 直接抓回 403，所以改由能讀到頁面的
// 管道（Muse 瀏覽器排程）把 HTML POST 進來。POST body 就是原始 HTML。
import { parseStocks, parseTimes, CHART_TOP_N } from '../lib/parse.js';
import { getDb, log, expireAt, tpeDay } from '../lib/db.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Ingest-Key');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const key = process.env.INGEST_KEY;
  if (key && req.headers['x-ingest-key'] !== key) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  let db;
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const html = Buffer.concat(chunks).toString('utf8');
    if (html.length < 10000) throw new Error(`HTML 太短（${html.length} bytes），不是完整頁面`);

    const { updatedAt, windowStart } = parseTimes(html);
    if (!updatedAt) throw new Error('找不到頁面的更新時間，頁面格式可能改了');

    const { rows, counts } = parseStocks(html);
    const inChart = counts.coldUp + counts.hotUp + counts.coldDown + counts.hotDown;
    if (rows.length < CHART_TOP_N || inChart !== CHART_TOP_N) {
      throw new Error(`拆出來的檔數不對：共 ${rows.length} 檔，散布圖 ${inChart} 檔(應為 ${CHART_TOP_N})，頁面格式可能改了`);
    }

    db = await getDb();
    const at = new Date(updatedAt);
    const exists = await db.collection('snapshots').findOne({ updated_at: at }, { projection: { _id: 1 } });
    if (exists) {
      return res.status(200).json({ status: 'skip', reason: '頁面還沒更新', updatedAt });
    }

    const snap = {
      updated_at: at,
      day: tpeDay(at),
      window_start: windowStart ? new Date(windowStart) : null,
      fetched_at: new Date(),
      expire_at: expireAt(at),
      n_rows: rows.length,
      counts,
      source: 'ingest',
    };
    const { insertedId } = await db.collection('snapshots').insertOne(snap);

    await db.collection('points').insertMany(rows.map((x) => ({
      snapshot_id: insertedId,
      updated_at: at,
      day: snap.day,
      code: x.code,
      name: x.name,
      ind: x.ind,
      rank: x.rank,
      heat: x.heat,
      surge: x.surge,
      d5: x.d5,
      d1: x.d1,
      tvx: x.tvx,
      in_chart: x.in_chart,
      quad: x.quad,
    })), { ordered: false });

    await log(db, 'ok', `ingest ${updatedAt} 存了 ${rows.length} 檔；冷漲 ${counts.coldUp}、熱漲 ${counts.hotUp}、冷跌 ${counts.coldDown}、熱跌 ${counts.hotDown}`);
    return res.status(200).json({ status: 'ok', updatedAt, rows: rows.length, counts });
  } catch (e) {
    if (e?.code === 11000) return res.status(200).json({ status: 'skip', reason: '同時有另一次在存' });
    if (db) await log(db, 'error', `ingest ${e.message}`);
    return res.status(500).json({ status: 'error', error: e.message });
  }
}
