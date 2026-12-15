// aiming-stats — Aiming Cookie landing page minimal analytics
// POST /api/stats/c  collect: {t:"pv"|"dl", p:path, r:referrer, d:download_url}
// GET  /api/stats/v?t=<STATS_TOKEN>  dashboard (HTML)
// Privacy: no cookies; raw IP is never stored, only a "day + IP + UA" hash prefix for coarse deduplication.

const ALLOWED_HOSTS = new Set(['aimingcookie.com', 'www.aimingcookie.com']);
const DAY = 86400000;

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function collect(req, env) {
  const origin = req.headers.get('origin') || req.headers.get('referer') || '';
  let host = '';
  try { host = new URL(origin).host; } catch (e) {}
  if (!ALLOWED_HOSTS.has(host)) return new Response(null, { status: 403 });

  let d = null;
  try { d = await req.json(); } catch (e) {}
  if (!d || (d.t !== 'pv' && d.t !== 'dl')) return new Response(null, { status: 204 });

  const day = new Date().toISOString().slice(0, 10);
  const ip = req.headers.get('cf-connecting-ip') || '';
  const ua = req.headers.get('user-agent') || '';
  const uid = (await sha256Hex(ip + '|' + ua + '|' + day)).slice(0, 16);

  await env.DB.prepare(
    'INSERT INTO events (ts, type, path, ref, country, dl, uid) VALUES (?,?,?,?,?,?,?)'
  ).bind(
    Date.now(), d.t,
    String(d.p || '/').slice(0, 120),
    host,
    req.headers.get('cf-ipcountry') || '',
    String(d.d || '').slice(0, 200),
    uid
  ).run();
  return new Response(null, { status: 204 });
}

async function dashboard(url, env) {
  if (url.searchParams.get('t') !== env.STATS_TOKEN) {
    return new Response('forbidden', { status: 403 });
  }
  const now = Date.now();
  const q = async (sql, ...binds) => (await env.DB.prepare(sql).bind(...binds).all()).results;

  const win = async (ms) => {
    const rows = await q(
      `SELECT
         SUM(CASE WHEN type='pv' THEN 1 ELSE 0 END) AS pv,
         COUNT(DISTINCT CASE WHEN type='pv' THEN uid END) AS uniq,
         SUM(CASE WHEN type='dl' THEN 1 ELSE 0 END) AS dl
       FROM events WHERE ts > ?`, now - ms);
    return rows[0] || {};
  };
  const [today, d7, d30] = [await win(0.9 * DAY), await win(7 * DAY), await win(30 * DAY)];
  const daily = await q(
    `SELECT date(ts/1000, 'unixepoch') AS day,
            SUM(CASE WHEN type='pv' THEN 1 ELSE 0 END) AS pv,
            COUNT(DISTINCT CASE WHEN type='pv' THEN uid END) AS uniq,
            SUM(CASE WHEN type='dl' THEN 1 ELSE 0 END) AS dl
     FROM events WHERE ts > ? GROUP BY day ORDER BY day DESC LIMIT 14`, now - 14 * DAY);
  const refs = await q(
    `SELECT ref, COUNT(*) AS n FROM events WHERE type='pv' AND ts > ? AND ref != ''
     GROUP BY ref ORDER BY n DESC LIMIT 10`, now - 30 * DAY);
  const countries = await q(
    `SELECT country, COUNT(*) AS n FROM events WHERE type='pv' AND ts > ? AND country != ''
     GROUP BY country ORDER BY n DESC LIMIT 10`, now - 30 * DAY);
  const dls = await q(
    `SELECT dl, COUNT(*) AS n FROM events WHERE type='dl' AND ts > ?
     GROUP BY dl ORDER BY n DESC LIMIT 10`, now - 30 * DAY);

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const table = (head, rows) => rows.length
    ? `<table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${
        rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    : '<p class="empty">(no data yet)</p>';
  const card = (label, v) => `<div class="card"><div class="num">${v ?? 0}</div><div class="label">${esc(label)}</div></div>`;

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Stats · Aiming Cookie</title><style>
  body{font-family:'Inter','PingFang SC','Microsoft YaHei',sans-serif;background:#f7f5f0;color:#24211d;margin:0;padding:32px;}
  h1{font-size:22px;margin:0 0 6px;} .sub{color:#625c54;font-size:13px;margin-bottom:28px;}
  h2{font-size:16px;margin:32px 0 12px;}
  .cards{display:flex;gap:16px;flex-wrap:wrap;} .card{background:#fffdf8;border:1px solid #cec6bc;border-radius:12px;padding:16px 24px;min-width:120px;}
  .num{font-size:26px;font-weight:700;} .label{color:#625c54;font-size:12px;margin-top:4px;}
  table{border-collapse:collapse;background:#fffdf8;border:1px solid #cec6bc;border-radius:8px;overflow:hidden;width:100%;max-width:560px;}
  th,td{padding:8px 14px;font-size:14px;border-bottom:1px solid #eee9e1;text-align:left;} th{color:#625c54;font-weight:600;}
  tr:last-child td{border-bottom:none;} .empty{color:#625c54;font-size:14px;} .grp{font-size:13px;color:#625c54;margin:26px 0 -6px;}
</style></head><body>
<h1>Aiming Cookie · Landing page stats</h1>
<div class="sub">Generated at ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC · self-hosted analytics, no cookies</div>

<div class="grp">Page views / unique visitors (day-deduplicated) / download clicks</div>
<div class="cards">
  ${card('Today PV', today.pv)}${card('Today visitors', today.uniq)}${card('Today downloads', today.dl)}
  ${card('7-day PV', d7.pv)}${card('7-day visitors', d7.uniq)}${card('7-day downloads', d7.dl)}
  ${card('30-day PV', d30.pv)}${card('30-day visitors', d30.uniq)}${card('30-day downloads', d30.dl)}
</div>

<h2>Last 14 days</h2>
${table(['Date', 'PV', 'Visitors', 'Downloads'], daily.map(r => [r.day, r.pv, r.uniq, r.dl]))}

<h2>Sources (30 days)</h2>
${table(['Referrer', 'PV'], refs.map(r => [r.ref || '(direct/empty)', r.n]))}

<h2>Country/region (30 days)</h2>
${table(['Region', 'PV'], countries.map(r => [r.country, r.n]))}

<h2>Download click details (30 days)</h2>
${table(['Target', 'Clicks'], dls.map(r => [r.dl, r.n]))}
</body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/stats/c') {
      if (req.method !== 'POST') return new Response(null, { status: 204 });
      return collect(req, env);
    }
    if (url.pathname === '/api/stats/v') return dashboard(url, env);
    return new Response('not found', { status: 404 });
  }
};
