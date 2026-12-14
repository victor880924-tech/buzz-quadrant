// Vercel 排程每 10 分鐘呼叫一次：抓 toalpha 股市輿情頁，頁面有更新就存一份
import { parseStocks, parseTimes, CHART_TOP_N } from '../lib/parse.js';
import { getDb, log, expireAt, tpeDay } from '../lib/db.js';

const SOURCE = 'https://toalpha.tw/news/buzz';

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  let db;
  try {
    db = await getDb();
    const r = await fetch(SOURCE, {
      headers: {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
      Referer: 'https://toalpha.tw/',
      },
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`抓取頁面失敗 HTTP ${r.status}`);
    const html = await r.text();

    const { updatedAt, windowStart } = parseTimes(html);
    if (!updatedAt) throw new Error('找不到頁面的更新時間，頁面格式可能改了');

    const { rows, counts } = parseStocks(html);
    const inChart = counts.coldUp + counts.hotUp + counts.coldDown + counts.hotDown;
    if (rows.length < CHART_TOP_N || inChart !== CHART_TOP_N) {
      throw new Error(`拆出來的檔數不對：共 ${rows.length} 檔，散布圖 ${inChart} 檔(應為 ${CHART_TOP_N})，頁面格式可能改了`);
    }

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

    await log(db, 'ok', `${updatedAt} 存了 ${rows.length} 檔；冷漲 ${counts.coldUp}、熱漲 ${counts.hotUp}、冷跌 ${counts.coldDown}、熱跌 ${counts.hotDown}`);
    return res.status(200).json({ status: 'ok', updatedAt, rows: rows.length, counts });
  } catch (e) {
    if (e?.code === 11000) return res.status(200).json({ status: 'skip', reason: '同時有另一次在存' });
    if (db) await log(db, 'error', e.message);
    return res.status(500).json({ status: 'error', error: e.message });
  }
}
