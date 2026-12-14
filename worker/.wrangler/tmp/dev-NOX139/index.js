var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
import { DurableObject } from "cloudflare:workers";

// src/config.js
var CONFIG = {
  firstClass: "2027-01-02",
  weeksAhead: 10,
  times: [
    { value: "10:00", label: "10:00 am" },
    { value: "11:00", label: "11:00 am" }
  ],
  capacity: 6,
  skipDates: [
    // "2027-02-13",
  ],
  location: "blnd studio \xB7 newton highlands",
  className: "mat pilates",
  packages: {
    single: { label: "single class", classes: 1, priceCents: 3e3 },
    pack: { label: "4-class pack", classes: 4, priceCents: 1e4 }
  },
  holdMinutes: 30
};

// src/index.js
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var pad = /* @__PURE__ */ __name((n) => String(n).padStart(2, "0"), "pad");
function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
__name(addDays, "addDays");
function nowEastern() {
  const p = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(/* @__PURE__ */ new Date()).forEach((x) => {
    p[x.type] = x.value;
  });
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
__name(nowEastern, "nowEastern");
var dateLabel = /* @__PURE__ */ __name((key) => {
  const [, m, d] = key.split("-").map(Number);
  return `sat, ${MONTHS[m - 1]} ${d}`;
}, "dateLabel");
var timeLabel = /* @__PURE__ */ __name((t) => (CONFIG.times.find((x) => x.value === t) || { label: t }).label, "timeLabel");
var slotLabel = /* @__PURE__ */ __name((s) => `${dateLabel(s.date)} \xB7 ${timeLabel(s.time)}`, "slotLabel");
function openClasses() {
  const now = nowEastern();
  let start = CONFIG.firstClass;
  while (start < now.date) start = addDays(start, 7);
  const out = [];
  for (let i = 0; i < CONFIG.weeksAhead; i++) {
    const date = addDays(start, i * 7);
    if (CONFIG.skipDates.includes(date)) continue;
    for (const t of CONFIG.times) {
      if (date === now.date && t.value <= now.time) continue;
      out.push({ date, time: t.value });
    }
  }
  return out;
}
__name(openClasses, "openClasses");
var Ledger = class extends DurableObject {
  static {
    __name(this, "Ledger");
  }
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,            -- pending | confirmed | released | removed
        package TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT,
        notes TEXT,
        amount_cents INTEGER NOT NULL,
        session_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS booking_slots (
        booking_id TEXT NOT NULL,
        date TEXT NOT NULL,
        time TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS slots_by_class ON booking_slots(date, time);
      CREATE INDEX IF NOT EXISTS bookings_by_session ON bookings(session_id);
    `);
  }
  counts() {
    const out = {};
    for (const r of this.sql.exec(`
      SELECT s.date, s.time, COUNT(*) AS n FROM booking_slots s
      JOIN bookings b ON b.id = s.booking_id
      WHERE b.status IN ('pending', 'confirmed')
      GROUP BY s.date, s.time`)) {
      out[`${r.date} ${r.time}`] = r.n;
    }
    return out;
  }
  /** hold spots for a new booking — all or nothing */
  hold(b) {
    const counts = this.counts();
    const full = b.slots.filter((s) => (counts[`${s.date} ${s.time}`] || 0) >= CONFIG.capacity);
    if (full.length) return { ok: false, full };
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO bookings (id, status, package, name, email, phone, notes, amount_cents, created_at, updated_at)
       VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id,
      b.pkg,
      b.name,
      b.email,
      b.phone,
      b.notes,
      b.amountCents,
      now,
      now
    );
    for (const s of b.slots) {
      this.sql.exec(`INSERT INTO booking_slots (booking_id, date, time) VALUES (?, ?, ?)`, b.id, s.date, s.time);
    }
    return { ok: true };
  }
  attachSession(id, sessionId) {
    this.sql.exec(`UPDATE bookings SET session_id = ?, updated_at = ? WHERE id = ?`, sessionId, Date.now(), id);
  }
  setStatus(id, status, onlyFrom) {
    const from = onlyFrom ? ` AND status IN (${onlyFrom.map(() => "?").join(",")})` : "";
    this.sql.exec(
      `UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?${from}`,
      status,
      Date.now(),
      id,
      ...onlyFrom || []
    );
    return this.get(id);
  }
  confirm(id) {
    return this.setStatus(id, "confirmed", ["pending", "released"]);
  }
  release(id) {
    return this.setStatus(id, "released", ["pending"]);
  }
  remove(id) {
    return this.setStatus(id, "removed", ["confirmed"]);
  }
  get(id) {
    const b = this.sql.exec(`SELECT * FROM bookings WHERE id = ?`, id).toArray()[0];
    if (!b) return null;
    b.slots = this.sql.exec(`SELECT date, time FROM booking_slots WHERE booking_id = ? ORDER BY date, time`, id).toArray();
    return b;
  }
  pending() {
    return this.sql.exec(`SELECT id, session_id, created_at FROM bookings WHERE status = 'pending' ORDER BY created_at LIMIT 50`).toArray();
  }
  /** confirmed + pending people for every class on or after fromDate */
  roster(fromDate) {
    return this.sql.exec(`
      SELECT s.date, s.time, b.id, b.status, b.package, b.name, b.email, b.phone, b.notes, b.created_at
      FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
      WHERE s.date >= ? AND b.status IN ('pending', 'confirmed')
      ORDER BY s.date, s.time, b.created_at`, fromDate).toArray();
  }
};
var ledger = /* @__PURE__ */ __name((env) => env.LEDGER.get(env.LEDGER.idFromName("ledger")), "ledger");
function formEncode(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === void 0 || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
__name(formEncode, "formEncode");
async function stripe(env, method, path, params) {
  const base = env.STRIPE_API_BASE || "https://api.stripe.com";
  const res = await fetch(`${base}/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params ? formEncode(params).toString() : void 0
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error && data.error.message || `stripe ${res.status}`);
    err.stripe = data.error;
    throw err;
  }
  return data;
}
__name(stripe, "stripe");
var isPaid = /* @__PURE__ */ __name((s) => s.status === "complete" && (s.payment_status === "paid" || s.payment_status === "no_payment_required"), "isPaid");
async function settle(env, bookingId, sessionId) {
  const L = ledger(env);
  const s = await stripe(env, "GET", `checkout/sessions/${sessionId}`);
  if (isPaid(s)) return L.confirm(bookingId);
  if (s.status === "expired") return L.release(bookingId);
  return L.get(bookingId);
}
__name(settle, "settle");
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS } }), "json");
var publicBooking = /* @__PURE__ */ __name((b) => b && {
  status: b.status,
  package: CONFIG.packages[b.package].label,
  amount: `$${(b.amount_cents / 100).toFixed(0)}`,
  name: b.name,
  email: b.email,
  classes: b.slots.map(slotLabel),
  location: CONFIG.location
}, "publicBooking");
function cleanText(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
__name(cleanText, "cleanText");
async function availability(env) {
  const counts = await ledger(env).counts();
  const classes = openClasses().map((c) => ({
    date: c.date,
    time: c.time,
    dateLabel: dateLabel(c.date),
    timeLabel: timeLabel(c.time),
    spotsLeft: Math.max(0, CONFIG.capacity - (counts[`${c.date} ${c.time}`] || 0))
  }));
  return json({
    classes,
    capacity: CONFIG.capacity,
    location: CONFIG.location,
    packages: Object.fromEntries(Object.entries(CONFIG.packages).map(([k, p]) => [k, { label: p.label, classes: p.classes, price: p.priceCents / 100 }]))
  });
}
__name(availability, "availability");
async function checkout(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad request" }, 400);
  }
  const pkg = CONFIG.packages[body.package] ? body.package : null;
  const name = cleanText(body.name, 100);
  const email = cleanText(body.email, 200);
  const phone = cleanText(body.phone, 30);
  const notes = cleanText(body.notes, 1e3);
  if (!pkg) return json({ error: "pick single class or 4-class pack" }, 400);
  if (!name) return json({ error: "we need your name" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "that email doesn't look right" }, 400);
  const open = new Set(openClasses().map((c) => `${c.date} ${c.time}`));
  const seen = /* @__PURE__ */ new Set();
  const slots = [];
  for (const s of Array.isArray(body.slots) ? body.slots : []) {
    const key = `${s && s.date} ${s && s.time}`;
    if (!open.has(key)) return json({ error: "one of those classes isn't open for booking anymore \u2014 refresh and pick again" }, 409);
    if (seen.has(key)) continue;
    seen.add(key);
    slots.push({ date: s.date, time: s.time });
  }
  slots.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const p = CONFIG.packages[pkg];
  if (slots.length !== p.classes) {
    return json({ error: p.classes === 1 ? "pick one class" : `pick ${p.classes} different classes for your pack` }, 400);
  }
  const id = crypto.randomUUID();
  const L = ledger(env);
  const held = await L.hold({ id, pkg, slots, name, email, phone, notes, amountCents: p.priceCents });
  if (!held.ok) {
    return json({ error: `sorry \u2014 ${held.full.map(slotLabel).join(" and ")} just filled up. pick another?`, full: held.full }, 409);
  }
  let back = `${env.SITE_URL}/contact.html`;
  try {
    const u = new URL(body.returnUrl);
    if (u.protocol === "https:" || u.hostname === "localhost") back = u.origin + u.pathname;
  } catch {
  }
  const what = `${CONFIG.className} at ${CONFIG.location}`;
  const when = slots.map(slotLabel).join(" | ");
  try {
    const session = await stripe(env, "POST", "checkout/sessions", {
      mode: "payment",
      customer_email: email,
      client_reference_id: id,
      expires_at: Math.floor(Date.now() / 1e3) + CONFIG.holdMinutes * 60 + 60,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: p.priceCents,
          product_data: { name: `just a weekly class \u2014 ${p.label}`, description: `${what} \xB7 ${when}` }
        }
      }],
      payment_intent_data: {
        description: `just a weekly class \u2014 ${p.label}: ${when}`,
        receipt_email: email,
        metadata: { booking_id: id }
      },
      metadata: { booking_id: id, classes: when.slice(0, 480) },
      custom_text: {
        submit: { message: `your spot${slots.length > 1 ? "s are" : " is"} held for ${CONFIG.holdMinutes} minutes while you check out \u{1F451}` }
      },
      success_url: `${back}?booked={CHECKOUT_SESSION_ID}#weekly-class`,
      cancel_url: `${back}?canceled=${id}#weekly-class`
    });
    await L.attachSession(id, session.id);
    return json({ url: session.url });
  } catch (err) {
    await L.release(id);
    console.error("stripe checkout failed", err.message);
    const testMode = /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || "");
    return json({
      error: "payment page didn't load \u2014 please try again in a minute",
      ...testMode ? { detail: err.message } : {}
    }, 502);
  }
}
__name(checkout, "checkout");
async function bookingStatus(url, env) {
  const sessionId = url.searchParams.get("session_id") || "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return json({ error: "bad session" }, 400);
  let s;
  try {
    s = await stripe(env, "GET", `checkout/sessions/${sessionId}`);
  } catch {
    return json({ error: "not found" }, 404);
  }
  const id = s.metadata && s.metadata.booking_id;
  if (!id) return json({ error: "not found" }, 404);
  const b = isPaid(s) ? await ledger(env).confirm(id) : await ledger(env).get(id);
  return json(publicBooking(b));
}
__name(bookingStatus, "bookingStatus");
async function releaseHold(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad request" }, 400);
  }
  const L = ledger(env);
  const b = await L.get(String(body.booking_id || ""));
  if (!b || b.status !== "pending") return json({ ok: true });
  if (!b.session_id) {
    await L.release(b.id);
    return json({ ok: true });
  }
  try {
    await stripe(env, "POST", `checkout/sessions/${b.session_id}/expire`);
  } catch {
  }
  const after = await settle(env, b.id, b.session_id);
  return json({ ok: true, status: after && after.status });
}
__name(releaseHold, "releaseHold");
function checkAdmin(request, env) {
  const h = request.headers.get("Authorization") || "";
  if (!env.ADMIN_PASSWORD || !h.startsWith("Basic ")) return false;
  let pass = "";
  try {
    pass = atob(h.slice(6)).split(":").slice(1).join(":");
  } catch {
    return false;
  }
  const a = new TextEncoder().encode(pass);
  const b = new TextEncoder().encode(env.ADMIN_PASSWORD);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
__name(checkAdmin, "checkAdmin");
var esc = /* @__PURE__ */ __name((s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]), "esc");
async function adminPage(env) {
  const today = nowEastern().date;
  const rows = await ledger(env).roster(today);
  const byClass = /* @__PURE__ */ new Map();
  for (const c of openClasses().concat(rows.map((r) => ({ date: r.date, time: r.time })))) {
    const k = `${c.date} ${c.time}`;
    if (!byClass.has(k)) byClass.set(k, { date: c.date, time: c.time, people: [] });
  }
  for (const r of rows) byClass.get(`${r.date} ${r.time}`).people.push(r);
  const classes = [...byClass.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const cards = classes.map((c) => {
    const confirmed = c.people.filter((p) => p.status === "confirmed");
    const pending = c.people.length - confirmed.length;
    const list = confirmed.length ? `<ol>${confirmed.map((p) => `<li><strong>${esc(p.name)}</strong>
          <span>${esc(p.email)}${p.phone ? " \xB7 " + esc(p.phone) : ""} \xB7 ${esc(CONFIG.packages[p.package].label)}</span>
          ${p.notes ? `<em>\u201C${esc(p.notes)}\u201D</em>` : ""}
          <form method="post" action="/admin/remove" onsubmit="return confirm('remove this person? this frees their spot in every class of their booking (all 4 for a pack). refund them in stripe separately.')">
            <input type="hidden" name="id" value="${esc(p.id)}"><button>remove</button></form></li>`).join("")}</ol>` : `<p class="empty">no one yet</p>`;
    return `<section><h2>${esc(slotLabel(c))} <small>${confirmed.length}/${CONFIG.capacity}${pending ? ` \xB7 ${pending} checking out` : ""}</small></h2>${list}</section>`;
  }).join("");
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>class roster \u2014 just a pilates princess</title><style>
body{font-family:Karla,Helvetica,Arial,sans-serif;background:#f2ecf9;color:#33224b;margin:0;padding:1.5rem;max-width:760px;margin-inline:auto}
h1{font-family:Georgia,serif;font-weight:600}h2{font-family:Georgia,serif;font-size:1.25rem;margin:0 0 .6rem}h2 small{font-family:Karla,sans-serif;font-size:.85rem;color:#c98b2d;margin-left:.4rem}
section{background:#fdfcfe;border-radius:14px;padding:1rem 1.2rem;margin-bottom:1rem;box-shadow:0 6px 18px rgba(51,34,75,.08)}
ol{margin:0;padding-left:1.3rem}li{margin:.45rem 0}li span{display:block;font-size:.85rem;color:#5a4678}li em{display:block;font-size:.85rem;color:#7b5ea7}
li form{display:inline}li button{font-size:.75rem;border:1px solid #cdb9e6;background:none;color:#a04545;border-radius:99px;padding:.1rem .6rem;cursor:pointer;margin-top:.2rem}
.empty{color:#9a8ab3;margin:0}p.note{color:#5a4678;font-size:.9rem}</style></head><body>
<h1>class roster \u{1F451}</h1><p class="note">paid bookings only. "checking out" = someone's on the stripe payment page right now (spot held up to ${CONFIG.holdMinutes} min). refunds happen in your stripe dashboard.</p>
${cards}</body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
__name(adminPage, "adminPage");
async function adminRemove(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("forbidden", { status: 403 });
  const form = await request.formData();
  await ledger(env).remove(String(form.get("id") || ""));
  return Response.redirect(new URL("/admin", request.url).toString(), 303);
}
__name(adminRemove, "adminRemove");
var src_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    try {
      if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
      if (pathname === "/api/availability" && request.method === "GET") return await availability(env);
      if (pathname === "/api/checkout" && request.method === "POST") return await checkout(request, env);
      if (pathname === "/api/booking" && request.method === "GET") return await bookingStatus(url, env);
      if (pathname === "/api/release" && request.method === "POST") return await releaseHold(request, env);
      if (pathname === "/admin" || pathname === "/admin/remove") {
        if (!checkAdmin(request, env)) {
          return new Response("roster is password protected", {
            status: 401,
            headers: { "WWW-Authenticate": 'Basic realm="class roster", charset="UTF-8"' }
          });
        }
        if (pathname === "/admin" && request.method === "GET") return await adminPage(env);
        if (pathname === "/admin/remove" && request.method === "POST") return await adminRemove(request, env);
      }
      if (pathname === "/") return Response.redirect(`${env.SITE_URL}/contact.html#weekly-class`, 302);
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: "something went wrong \u2014 please try again" }, 500);
    }
  },
  // every 10 minutes: settle bookings stuck in "pending"
  async scheduled(event, env, ctx) {
    const L = ledger(env);
    for (const b of await L.pending()) {
      try {
        if (!b.session_id) {
          if (Date.now() - b.created_at > 5 * 60 * 1e3) await L.release(b.id);
          continue;
        }
        await settle(env, b.id, b.session_id);
      } catch (err) {
        console.error("settle failed", b.id, err.message);
      }
    }
  }
};

// ../../tools/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../tools/node_modules/wrangler/templates/middleware/middleware-scheduled.ts
var scheduled = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  const url = new URL(request.url);
  if (url.pathname === "/__scheduled") {
    const cron = url.searchParams.get("cron") ?? "";
    await middlewareCtx.dispatch("scheduled", { cron });
    return new Response("Ran scheduled event");
  }
  const resp = await middlewareCtx.next(request, env);
  if (request.headers.get("referer")?.endsWith("/__scheduled") && url.pathname === "/favicon.ico" && resp.status === 500) {
    return new Response(null, { status: 404 });
  }
  return resp;
}, "scheduled");
var middleware_scheduled_default = scheduled;

// ../../tools/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-lAMnWN/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_scheduled_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../tools/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-lAMnWN/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  Ledger,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
