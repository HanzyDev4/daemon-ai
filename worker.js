import { jwtVerify, createRemoteJWKSet } from "jose";

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

async function authenticate(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Response(JSON.stringify({ error: "Silakan login dengan Google terlebih dahulu." }), { status: 401 });
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID
    });
    if (payload.sub == null || payload.sub === "") throw new Error("Missing subject");
    return { uid: String(payload.sub), name: String(payload.name || ""), email: String(payload.email || ""), picture: String(payload.picture || "") };
  } catch {
    throw new Response(JSON.stringify({ error: "Sesi login tidak valid. Silakan login ulang." }), { status: 401 });
  }
}

function planFor(row, now) {
  const vip = row.plan === "vip_plus" && Number(row.vip_until || 0) > now;
  return vip
    ? { plan: "vip_plus", limit: 300, cooldownMs: 2 * 60 * 60 * 1000 }
    : { plan: "free", limit: 150, cooldownMs: 24 * 60 * 60 * 1000 };
}

async function getUser(env, user) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users (uid, email, name, plan, used, reset_at, vip_until, created_at) VALUES (?, ?, ?, 'free', 0, NULL, 0, ?)"
  ).bind(user.uid, user.email, user.name, Date.now()).run();
  return env.DB.prepare("SELECT * FROM users WHERE uid = ?").bind(user.uid).first();
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/health" && request.method === "GET") return json({ status: "ok", platform: "cloudflare-workers" });
  if (!["GET", "POST"].includes(request.method)) return json({ error: "Method tidak didukung." }, 405);

  let user;
  try { user = await authenticate(request, env); }
  catch (response) { return new Response(response.body, { status: response.status, headers: { "Content-Type": "application/json" } }); }

  if (url.pathname === "/api/me" && request.method === "GET") {
    try {
      const row = await getUser(env, user);
      const now = Date.now();
      const plan = planFor(row, now);
      const cooling = Number(row.reset_at || 0) > now;
      return json({
        uid: user.uid, name: user.name, email: user.email, photoURL: user.picture,
        plan: plan.plan, used: cooling ? plan.limit : Number(row.used || 0),
        limit: plan.limit, cooldownUntil: cooling ? new Date(Number(row.reset_at)).toISOString() : null,
        vipUntil: row.vip_until ? new Date(Number(row.vip_until)).toISOString() : null
      });
    } catch (e) { return json({ error: "Gagal memuat profil database." }, 500); }
  }

  if (url.pathname === "/api/chat" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Format permintaan tidak valid." }, 400); }
    const prompt = String(body?.message || "").trim();
    if (!prompt || prompt.length > 8000) return json({ error: "Pesan wajib diisi (maksimal 8.000 karakter)." }, 400);
    if (!env.DB) return json({ error: "Database D1 belum dikonfigurasi." }, 503);

    try {
      const row = await getUser(env, user);
      const now = Date.now();
      let plan = planFor(row, now);
      if (Number(row.reset_at || 0) > now) {
        return json({ error: "Batas pesan tercapai. Akun sedang cooldown.", cooldownUntil: new Date(Number(row.reset_at)).toISOString(), plan: plan.plan }, 429);
      }
      if (Number(row.reset_at || 0) && Number(row.reset_at) <= now) {
        await env.DB.prepare("UPDATE users SET used = 0, reset_at = NULL WHERE uid = ? AND reset_at <= ?").bind(user.uid, now).run();
      }

      const next = await env.DB.prepare(
        "UPDATE users SET used = used + 1, email = ?, name = ?, reset_at = CASE WHEN used + 1 >= ? THEN ? ELSE reset_at END WHERE uid = ? AND (reset_at IS NULL OR reset_at <= ?) AND used < ? RETURNING used"
      ).bind(user.email, user.name, plan.limit, now + plan.cooldownMs, user.uid, now, plan.limit).first();

      if (!next) {
        const latest = await env.DB.prepare("SELECT * FROM users WHERE uid = ?").bind(user.uid).first();
        plan = planFor(latest, Date.now());
        const until = Number(latest.reset_at || 0) || (Date.now() + plan.cooldownMs);
        return json({ error: "Batas pesan tercapai. Akun sedang cooldown.", cooldownUntil: new Date(until).toISOString(), plan: plan.plan }, 429);
      }

      if (!env.DAEMON_TEXT_API) return json({ error: "Endpoint AI belum dikonfigurasi.", used: next.used }, 503);
      const upstreamUrl = new URL(env.DAEMON_TEXT_API);
      upstreamUrl.searchParams.set("q", prompt);
      const upstream = await fetch(upstreamUrl.toString(), {
        headers: env.DAEMON_UPSTREAM_API_KEY ? { Authorization: `Bearer ${env.DAEMON_UPSTREAM_API_KEY}` } : {},
        signal: AbortSignal.timeout(45000)
      });
      const raw = await upstream.text();
      if (!upstream.ok) return json({ error: "Penyedia AI sedang bermasalah.", used: next.used }, 502);
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = { response: raw }; }
      const answer = parsed.answer || parsed.response || parsed.result || parsed.message || parsed.data?.answer || parsed.data?.response;
      if (!answer || typeof answer !== "string") return json({ error: "Format jawaban API tidak dikenali. Periksa struktur JSON penyedia.", used: next.used }, 502);
      return json({ answer, used: next.used, limit: plan.limit, plan: plan.plan });
    } catch (e) {
      console.error("Daemon chat error", e);
      return json({ error: "Terjadi kesalahan saat memproses pesan." }, 500);
    }
  }

  if (url.pathname === "/api/media-capability" && request.method === "POST") {
    return json({
      error: "API teks yang saat ini terpasang belum menyediakan kontrak analisis gambar/video. Sambungkan provider multimodal yang mendukung file media.",
      multimodalEnabled: false
    }, 501);
  }
  return json({ error: "Endpoint tidak ditemukan." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  }
};
