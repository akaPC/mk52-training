// mk52 cloud sync — Cloudflare Worker + D1.
// Replaces the Supabase table + two SECURITY DEFINER RPCs with four routes:
//   GET  /api/data                 → every row  [{profile, state_blob, updated_at}]
//   GET  /api/data/:profile/meta   → {updated_at} (push guard; null if no row)
//   PUT  /api/data/:profile        → upsert {state_blob, pin_hash, updated_at}; 409 on PIN mismatch
//   POST /api/data/:profile/pin    → rotate PIN {state_blob, old_pin_hash, new_pin_hash, updated_at}; 409 on mismatch
// Every request must carry the shared app key in the X-App-Key header.
// Blobs are encrypted client-side; this server only stores ciphertext.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,PUT,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Key",
  "Access-Control-Max-Age": "86400",
};

const MAX_BLOB_BYTES = 900000; // D1 caps a single value at ~1 MB
const PROFILE_RE = /^[a-z0-9_-]{1,32}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

function parseRow(r) {
  let blob = null;
  try { blob = JSON.parse(r.state_blob); } catch (e) { blob = null; }
  return { profile: r.profile, state_blob: blob, updated_at: r.updated_at };
}

async function readBody(request) {
  let body;
  try { body = await request.json(); } catch (e) { return { error: json({ error: "invalid JSON body" }, 400) }; }
  if (!body || typeof body !== "object") return { error: json({ error: "invalid body" }, 400) };
  if (!body.state_blob || typeof body.state_blob !== "object") return { error: json({ error: "state_blob must be an object" }, 400) };
  if (typeof body.updated_at !== "string" || !body.updated_at) return { error: json({ error: "updated_at required" }, 400) };
  const blobText = JSON.stringify(body.state_blob);
  if (blobText.length > MAX_BLOB_BYTES) return { error: json({ error: "state_blob too large (" + blobText.length + " bytes; limit " + MAX_BLOB_BYTES + ")" }, 413) };
  return { body, blobText };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    const key = request.headers.get("X-App-Key") || "";
    if (!env.APP_KEY) return json({ error: "server has no APP_KEY secret configured" }, 500);
    if (key !== env.APP_KEY) return json({ error: "unauthorized" }, 401);

    const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
    if (parts[0] !== "api" || parts[1] !== "data") return json({ error: "not found" }, 404);
    const profile = parts.length > 2 ? decodeURIComponent(parts[2]) : null;
    const sub = parts.length > 3 ? parts[3] : null;
    if (profile !== null && !PROFILE_RE.test(profile)) return json({ error: "bad profile id" }, 400);

    try {
      // List all rows
      if (request.method === "GET" && profile === null) {
        const res = await env.DB.prepare("SELECT profile, state_blob, updated_at FROM app_data ORDER BY profile").all();
        return json((res.results || []).map(parseRow));
      }

      // Row timestamp (push guard)
      if (request.method === "GET" && profile && sub === "meta") {
        const row = await env.DB.prepare("SELECT updated_at FROM app_data WHERE profile = ?1").bind(profile).first();
        return json({ profile, updated_at: row ? row.updated_at : null });
      }

      // Upsert guarded by pin_hash
      if (request.method === "PUT" && profile && sub === null) {
        const { body, blobText, error } = await readBody(request);
        if (error) return error;
        if (typeof body.pin_hash !== "string" || !body.pin_hash) return json({ error: "pin_hash required" }, 400);
        const res = await env.DB.prepare(
          "INSERT INTO app_data (profile, state_blob, pin_hash, updated_at) VALUES (?1, ?2, ?3, ?4) " +
          "ON CONFLICT(profile) DO UPDATE SET state_blob = excluded.state_blob, pin_hash = excluded.pin_hash, updated_at = excluded.updated_at " +
          "WHERE app_data.pin_hash IS NULL OR app_data.pin_hash = excluded.pin_hash"
        ).bind(profile, blobText, body.pin_hash, body.updated_at).run();
        if (!res.meta || !res.meta.changes) return json({ error: "PIN mismatch — this row was created with a different PIN" }, 409);
        return json({ ok: true, profile, updated_at: body.updated_at });
      }

      // PIN rotation: only succeeds when the old hash matches (or row was never gated)
      if (request.method === "POST" && profile && sub === "pin") {
        const { body, blobText, error } = await readBody(request);
        if (error) return error;
        if (typeof body.new_pin_hash !== "string" || !body.new_pin_hash) return json({ error: "new_pin_hash required" }, 400);
        const oldHash = typeof body.old_pin_hash === "string" ? body.old_pin_hash : "";
        const res = await env.DB.prepare(
          "UPDATE app_data SET state_blob = ?1, pin_hash = ?2, updated_at = ?3 " +
          "WHERE profile = ?4 AND (pin_hash IS NULL OR pin_hash = ?5)"
        ).bind(blobText, body.new_pin_hash, body.updated_at, profile, oldHash).run();
        if (!res.meta || !res.meta.changes) return json({ error: "PIN mismatch — old PIN does not match this row (or row does not exist)" }, 409);
        return json({ ok: true, profile, updated_at: body.updated_at });
      }

      return json({ error: "method not allowed" }, 405);
    } catch (e) {
      return json({ error: "server error: " + (e && e.message ? e.message : String(e)) }, 500);
    }
  },
};
