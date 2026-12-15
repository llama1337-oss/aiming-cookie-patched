// Aiming Cookie download counter Worker (fronts dl.aimingcookie.com).
// The zone route dl.aimingcookie.com/* intercepts requests in this Worker: streams R2 bucket aiming-cookie-downloads
// to the client (Range/resume supported) and writes one event row to D1 database ac-downloads (GET recorded, HEAD not).
// Event types: installer / update_check (latest.json) / sig (signature file) / other.
// Each Range resume/partial request gets its own row (has_range=1); primary reporting metric uses has_range=0;
// counter failures do not affect the download (best-effort). Zero client/landing-page changes: URL, bytes, ETag, Range parity with R2 direct.
// Rollback: delete the zone route dl.aimingcookie.com/* and traffic immediately falls back to the original R2 custom domain (untouched).

function classify(path) {
  if (/-setup\.exe$/i.test(path)) return "installer";
  if (path === "latest.json") return "update_check";
  if (/\.sig$/i.test(path)) return "sig";
  return "other";
}

function parseVersion(path) {
  // Compatible with both legacy naming conventions: Aiming.Cookie_0.1.10 and Aiming_Cookie_1.2.2
  const m = path.match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}

// bytes=a-b / a- / -n → R2Range; returns null for unparseable or multi-range (treated as full-file 200)
function parseRange(header) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") return { suffix: Number(m[2]) };
  const offset = Number(m[1]);
  if (m[2] === "") return { offset: offset };
  const length = Number(m[2]) - offset + 1;
  return length > 0 ? { offset: offset, length: length } : null;
}

async function record(env, ev) {
  await env.DB.prepare(
    "INSERT INTO download_events (created_at, kind, path, version, has_range, country, ua) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
  ).bind(Date.now(), ev.kind, ev.path, ev.version, ev.hasRange, ev.country, ev.ua).run();
}

export default {
  async fetch(request, env, ctx) {
    const isHead = request.method === "HEAD";
    if (request.method !== "GET" && !isHead) {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const key = new URL(request.url).pathname.replace(/^\/+/, "");
    if (!key) return new Response("Not Found", { status: 404 });

    const range = isHead ? null : parseRange(request.headers.get("Range"));

    let object;
    try {
      object = isHead
        ? await env.DOWNLOADS.head(key)
        : await env.DOWNLOADS.get(key, range ? { range: range } : undefined);
    } catch (e) {
      if (range) return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": "bytes */*" } });
      return new Response("Bad Gateway", { status: 502 });
    }
    if (!object) return new Response("Not Found", { status: 404 });

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("ETag", object.httpEtag);
    if (object.uploaded) headers.set("Last-Modified", object.uploaded.toUTCString());
    headers.set("Accept-Ranges", "bytes");
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "max-age=14400"); // 对齐 R2 自定义域默认值
    headers.set("X-AC-Downloads", "worker"); // 验收标记：确认响应来自本 Worker

    let status = 200;
    if (range && object.range) {
      const offset = object.range.offset ?? 0;
      const length = object.range.length ?? object.size - offset;
      if (offset >= object.size || length <= 0) {
        return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + object.size } });
      }
      status = 206;
      headers.set("Content-Range", "bytes " + offset + "-" + (offset + length - 1) + "/" + object.size);
      headers.set("Content-Length", String(length));
    } else {
      headers.set("Content-Length", String(object.size));
    }

    if (!isHead) {
      ctx.waitUntil(record(env, {
        kind: classify(key),
        path: key,
        version: parseVersion(key),
        hasRange: status === 206 ? 1 : 0,
        country: (request.cf && request.cf.country) || null,
        ua: (request.headers.get("User-Agent") || "").slice(0, 200) || null,
      }).catch(function () {})); // 计数失败不阻塞下载
    }

    return new Response(isHead ? null : object.body, { status: status, headers: headers });
  },
};
