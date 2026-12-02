// Party tracker backend: Cloudflare Worker + KV.
// The sleep window is enforced here, on the server clock.

const WAKE_AT = Date.parse("2026-12-12T15:00:00-08:00"); // 3:00pm PT
const SLEEP_AT = Date.parse("2026-12-12T23:00:00-08:00"); // 11:00pm PT

// Temporary prod test: `wrangler deploy --var TEST_WAKE_AT:<ISO>` wakes the site early.
// A plain `wrangler deploy` (no --var) restores the real window.
function windowFor(env) {
  const w = env.TEST_WAKE_AT ? Date.parse(env.TEST_WAKE_AT) : NaN;
  return { wake: Number.isFinite(w) ? w : WAKE_AT, sleep: SLEEP_AT };
}
const MAX_PLACE_LEN = 120;
const MAX_HISTORY = 6;
const MAX_FAILS = 8; // failed password attempts per IP per 10 min

function nowMs(request, env) {
  // Dev-only time override: wrangler dev --var DEV:1, then ?now=<ISO>
  if (env.DEV === "1") {
    const q = new URL(request.url).searchParams.get("now");
    const t = q && Date.parse(q);
    if (t) return t;
  }
  return Date.now();
}

function phaseAt(t, win) {
  if (t < win.wake) return "sleeping-before";
  if (t >= win.sleep) return "sleeping-after";
  return "awake";
}

function corsHeaders(request, env) {
  const allowed = env.DEV === "1" ? "*" : env.ALLOWED_ORIGIN;
  const origin = request.headers.get("Origin");
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
  if (allowed === "*" || (origin && origin === allowed)) {
    h["Access-Control-Allow-Origin"] = allowed === "*" ? "*" : origin;
  }
  return h;
}

function json(body, status, request, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function readState(env) {
  const raw = await env.PARTY_KV.get("state");
  if (!raw) return { current: null, history: [] };
  try {
    return JSON.parse(raw);
  } catch {
    return { current: null, history: [] };
  }
}

// Only entries stamped inside the awake window are ever served, so test data
// written earlier can't show up at 3pm.
function inWindow(entry, win) {
  return entry && entry.updatedAt >= win.wake && entry.updatedAt < win.sleep;
}

function validCoord(n, min, max) {
  return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const t = nowMs(request, env);
    const win = windowFor(env);
    const phase = phaseAt(t, win);

    if (url.pathname === "/state" && request.method === "GET") {
      const base = { phase, now: t, wakeAt: win.wake, sleepAt: win.sleep };
      if (phase !== "awake") return json({ ...base, location: null, history: [] }, 200, request, env);
      const s = await readState(env);
      const current = inWindow(s.current, win) ? s.current : null;
      const history = s.history.filter((e) => inWindow(e, win));
      return json({ ...base, location: current, history }, 200, request, env);
    }

    if (url.pathname === "/update" && request.method === "POST") {
      if (phase !== "awake") return json({ error: "asleep", phase }, 423, request, env);

      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const failKey = `fail:${ip}`;
      const fails = parseInt((await env.PARTY_KV.get(failKey)) || "0", 10);
      if (fails >= MAX_FAILS) return json({ error: "too_many_attempts" }, 429, request, env);

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "bad_json" }, 400, request, env);
      }

      const password = typeof body.password === "string" ? body.password : "";
      if (!env.PARTY_PASSWORD || !(await safeEqual(password, env.PARTY_PASSWORD))) {
        await env.PARTY_KV.put(failKey, String(fails + 1), { expirationTtl: 600 });
        await new Promise((r) => setTimeout(r, 500));
        return json({ error: "wrong_password" }, 403, request, env);
      }

      const place = typeof body.place === "string" ? body.place.trim().slice(0, MAX_PLACE_LEN) : "";
      if (!place) return json({ error: "place_required" }, 400, request, env);

      const entry = { place, updatedAt: t };
      if (validCoord(body.lat, -90, 90) && validCoord(body.lng, -180, 180)) {
        entry.lat = body.lat;
        entry.lng = body.lng;
      }

      const s = await readState(env);
      const history = [entry, ...s.history.filter((e) => inWindow(e, win))].slice(0, MAX_HISTORY);
      await env.PARTY_KV.put("state", JSON.stringify({ current: entry, history }));
      return json({ ok: true, location: entry }, 200, request, env);
    }

    return json({ error: "not_found" }, 404, request, env);
  },
};
