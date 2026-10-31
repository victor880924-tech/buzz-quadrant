// 從 toalpha.tw/news/buzz 的 HTML 拆出每一檔的熱度、比平常、5 日漲跌。
// 頁面是 Next.js 伺服器渲染，資料放在 self.__next_f.push([1,"..."]) 的字串裡。

export const CHART_TOP_N = 150; // 頁面散布圖只畫熱度前 150 檔

function flightText(html) {
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  let out = '';
  while ((m = re.exec(html))) {
    try { out += JSON.parse(m[1]); } catch { /* 略過壞掉的片段 */ }
  }
  // 股票陣列在 flight 裡又被包了一層字串，把內層的跳脫還原
  return out.replace(/\\\\/g, '\u0000').replace(/\\"/g, '"').replace(/\u0000/g, '\\');
}

// 從 start 開始找配對的 }，會略過字串內的括號
function matchBrace(s, start) {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseStocks(html) {
  const s = flightText(html);
  const seen = new Map();
  let p = 0;
  while ((p = s.indexOf('{"id":"', p)) !== -1) {
    const end = matchBrace(s, p);
    if (end === -1) break;
    const chunk = s.slice(p, end + 1);
    p += 7;
    if (!chunk.includes('"surge"') || !chunk.includes('"heat"')) continue;
    let o;
    try { o = JSON.parse(chunk); } catch { continue; }
    if (!o.id || !o.name || seen.has(o.id)) continue;
    const px = o.px || {};
    seen.set(o.id, {
      code: String(o.id),
      name: String(o.name),
      ind: o.ind ? String(o.ind) : null,
      heat: num(o.heat),
      surge: num(o.surge),
      d5: num(px.d5),
      d1: num(px.d1),
      tvx: num(px.tvx),
    });
    p = end + 1;
  }
  const rows = [...seen.values()].filter((r) => r.heat != null);
  rows.sort((a, b) => b.heat - a.heat);
  rows.forEach((r, i) => { r.rank = i + 1; });

  // 進得了散布圖的：有比平常、有 5 日漲跌，取熱度前 150 檔
  const chartable = rows.filter((r) => r.surge != null && r.d5 != null).slice(0, CHART_TOP_N);
  const inChart = new Set(chartable.map((r) => r.code));
  const counts = { coldUp: 0, hotUp: 0, coldDown: 0, hotDown: 0 };
  for (const r of rows) {
    r.in_chart = inChart.has(r.code);
    r.quad = quadOf(r);
    if (r.in_chart) counts[r.quad]++;
  }
  return { rows, counts };
}

export function quadOf(r) {
  if (r.surge == null || r.d5 == null) return null;
  const hot = r.surge >= 1;
  const up = r.d5 >= 0;
  return (hot ? 'hot' : 'cold') + (up ? 'Up' : 'Down');
}

// 頁面標題的「更新 10/31 20:31」與「10/30 13:30 起」→ ISO 時間(台北時區)
export function parseTimes(html, now = new Date()) {
  const plain = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
  const upd = plain.match(/更新\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  const win = plain.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*起/);
  return {
    updatedAt: upd ? toIso(upd, now) : null,
    windowStart: win ? toIso(win, now) : null,
  };
}

function toIso(m, now) {
  const [, mo, d, h, mi] = m.map(Number);
  // 台北時間的年份；12 月看到 1 月的日期時要跨年，反之亦然
  const tpe = new Date(now.getTime() + 8 * 3600e3);
  let y = tpe.getUTCFullYear();
  const curMonth = tpe.getUTCMonth() + 1;
  if (mo === 12 && curMonth === 1) y -= 1;
  if (mo === 1 && curMonth === 12) y += 1;
  const pad = (n) => String(n).padStart(2, '0');
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00+08:00`;
}
