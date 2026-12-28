/* just a pilates princess — booking server
 *
 * flow: the website asks /api/availability for open classes → visitor picks
 * 1 saturday (single) or 4 (pack) → /api/checkout holds the spots and sends
 * them to stripe → after paying they land back on classes.html?booked=…,
 * which calls /api/booking to confirm. a cron every 10 min also confirms
 * paid bookings (in case someone closed the tab) and frees abandoned holds.
 *
 * you (neha) only ever need /admin — the class roster.
 * secrets (set by the github action): STRIPE_SECRET_KEY, ADMIN_PASSWORD
 */
import { DurableObject } from "cloudflare:workers";
import { CONFIG } from "./config.js";
import { sendConfirmation, sendEmail, buildWaitlistJoined, buildWaitlistOffer, startUtc, untilLabel } from "./email.js";
import { FEEDBACK_FORM, cleanFeedback, resultsPage, resultsCsv } from "./feedback.js";

// ---------------------------------------------------------------- schedule

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n) => String(n).padStart(2, "0");

function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

function nowEastern() {
  const p = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const dateLabel = (key) => {
  const [, m, d] = key.split("-").map(Number);
  return `sat, ${MONTHS[m - 1]} ${d}`;
};
const timeLabel = (t) => (CONFIG.times.find((x) => x.value === t) || { label: t }).label;
const slotLabel = (s) => `${dateLabel(s.date)} · ${timeLabel(s.time)}`;

/** every class that can still be booked, in order */
function openClasses() {
  const now = nowEastern();
  let start = CONFIG.firstClass;
  while (start < now.date) start = addDays(start, 7);
  const out = [];
  for (let i = 0; i < CONFIG.weeksAhead; i++) {
    const date = addDays(start, i * 7);
    if (CONFIG.lastClass && date > CONFIG.lastClass) break;
    if (CONFIG.skipDates.includes(date)) continue;
    for (const t of CONFIG.times) {
      if (date === now.date && t.value <= now.time) continue; // already started
      out.push({ date, time: t.value });
    }
  }
  return out;
}

/** open classes whose waitlist can still get an offer: class key → offer deadline (ms) */
function offerDeadlines() {
  const out = {};
  const cutoff = CONFIG.waitlist.offerCutoffMinutes * 60 * 1000;
  for (const c of openClasses()) {
    const deadline = startUtc(c.date, c.time).getTime() - cutoff;
    if (deadline > Date.now()) out[`${c.date} ${c.time}`] = deadline;
  }
  return out;
}
const offerableKeys = () => Object.keys(offerDeadlines());

// ---------------------------------------------------------------- ledger (durable object)
// one instance holds every booking, so spot counting is never racy.

export class Ledger extends DurableObject {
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
      CREATE TABLE IF NOT EXISTS waitlist (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        status TEXT NOT NULL,            -- waiting | offered | booked | expired | removed
        token TEXT,                      -- secret in the "claim your spot" link
        offered_until INTEGER,
        offer_emailed INTEGER,           -- 1 once the "a spot opened" email went out
        booking_id TEXT,                 -- the checkout they started from the link
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS waitlist_by_class ON waitlist(date, time, status);
      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at INTEGER NOT NULL,
        answers TEXT NOT NULL            -- anonymous: no name, email or ip
      );
    `);
    // emailed_at: when the thank-you email went out (0 = booked before emails existed)
    const cols = this.sql.exec(`PRAGMA table_info(bookings)`).toArray().map((c) => c.name);
    if (!cols.includes("pay_method")) {
      this.sql.exec(`ALTER TABLE bookings ADD COLUMN pay_method TEXT`);      // card | bank
      this.sql.exec(`ALTER TABLE bookings ADD COLUMN bank_state TEXT`);      // pending | cleared | late
    }
    if (!cols.includes("emailed_at")) {
      this.sql.exec(`ALTER TABLE bookings ADD COLUMN emailed_at INTEGER`);
      this.sql.exec(`UPDATE bookings SET emailed_at = 0 WHERE status = 'confirmed'`);
    }
  }

  logCheckoutError(e) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS checkout_errors (at INTEGER, method TEXT, message TEXT)`);
    this.sql.exec(`INSERT INTO checkout_errors (at, method, message) VALUES (?, ?, ?)`, Date.now(), e.method, String(e.message).slice(0, 500));
    this.sql.exec(`DELETE FROM checkout_errors WHERE at < ?`, Date.now() - 14 * 86400000);
  }
  recentCheckoutErrors() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS checkout_errors (at INTEGER, method TEXT, message TEXT)`);
    return this.sql.exec(`SELECT * FROM checkout_errors WHERE at > ? ORDER BY at DESC LIMIT 5`, Date.now() - 3 * 86400000).toArray();
  }

  setBankState(id, state) {
    this.sql.exec(`UPDATE bookings SET bank_state = ?, updated_at = ? WHERE id = ?`, state, Date.now(), id);
  }
  /** confirmed bank payments still waiting to clear */
  bankPending() {
    return this.sql.exec(`SELECT id, session_id, created_at, bank_state FROM bookings
      WHERE status = 'confirmed' AND pay_method = 'bank' AND bank_state IN ('pending','late') LIMIT 50`).toArray();
  }

  addFeedback(answers) {
    this.sql.exec(`INSERT INTO feedback (created_at, answers) VALUES (?, ?)`, Date.now(), JSON.stringify(answers));
  }
  feedbackRows() {
    return this.sql.exec(`SELECT created_at, answers FROM feedback ORDER BY id`).toArray();
  }

  /** claim a confirmed booking's thank-you email so it's only sent once */
  claimEmail(id) {
    const t = Date.now();
    this.sql.exec(`UPDATE bookings SET emailed_at = ? WHERE id = ? AND status = 'confirmed' AND emailed_at IS NULL`, t, id);
    const b = this.get(id);
    return b && b.status === "confirmed" && b.emailed_at === t ? b : null;
  }
  unclaimEmail(id) { this.sql.exec(`UPDATE bookings SET emailed_at = NULL WHERE id = ?`, id); }
  /** paid bookings from the last 3 days whose email hasn't gone out */
  unemailed() {
    return this.sql.exec(`SELECT id FROM bookings WHERE status = 'confirmed' AND emailed_at IS NULL AND updated_at > ? LIMIT 20`,
      Date.now() - 3 * 24 * 3600 * 1000).toArray();
  }

  /** spots taken per class: paid + checking out + held for a waitlist offer */
  counts() {
    const out = {};
    const add = (r) => { out[`${r.date} ${r.time}`] = (out[`${r.date} ${r.time}`] || 0) + r.n; };
    for (const r of this.sql.exec(`
      SELECT s.date, s.time, COUNT(*) AS n FROM booking_slots s
      JOIN bookings b ON b.id = s.booking_id
      WHERE b.status IN ('pending', 'confirmed')
      GROUP BY s.date, s.time`)) add(r);
    for (const r of this.sql.exec(`
      SELECT w.date, w.time, COUNT(*) AS n FROM waitlist w
      WHERE w.status = 'offered' AND NOT EXISTS (
        SELECT 1 FROM bookings b WHERE b.id = w.booking_id AND b.status IN ('pending', 'confirmed'))
      GROUP BY w.date, w.time`)) add(r);
    return out;
  }

  /** people waiting (not yet offered) per class */
  waiting() {
    const out = {};
    for (const r of this.sql.exec(`SELECT date, time, COUNT(*) AS n FROM waitlist WHERE status = 'waiting' GROUP BY date, time`)) {
      out[`${r.date} ${r.time}`] = r.n;
    }
    return out;
  }

  /** what the public sees: free spots, minus spots saved for people already waiting */
  publicCounts(offerable) {
    const taken = this.counts(), waiting = this.waiting(), out = {};
    for (const k of new Set([...Object.keys(taken), ...Object.keys(waiting)])) {
      out[k] = { taken: taken[k] || 0, waiting: waiting[k] || 0,
        reserved: (taken[k] || 0) + (offerable.includes(k) ? waiting[k] || 0 : 0) };
    }
    return out;
  }

  /** hold spots for a new booking — all or nothing. claim = a waitlist link's token */
  hold(b, offerable, claim) {
    const c = this.publicCounts(offerable);
    let entry = null;
    if (claim) {
      entry = this.sql.exec(`SELECT * FROM waitlist WHERE token = ?`, claim).toArray()[0];
      const s = b.slots[0];
      const active = entry && entry.booking_id &&
        this.sql.exec(`SELECT 1 FROM bookings WHERE id = ? AND status IN ('pending','confirmed')`, entry.booking_id).toArray().length;
      if (!entry || entry.status !== "offered" || entry.offered_until < Date.now() || active ||
          b.slots.length !== 1 || entry.date !== s.date || entry.time !== s.time) {
        return { ok: false, claimError: true };
      }
    }
    const full = b.slots.filter((s) => {
      if (entry) return false;                       // their spot is already held for them
      return ((c[`${s.date} ${s.time}`] || {}).reserved || 0) >= CONFIG.capacity;
    });
    if (full.length) return { ok: false, full };
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO bookings (id, status, package, name, email, phone, notes, amount_cents, pay_method, bank_state, created_at, updated_at)
       VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id, b.pkg, b.name, b.email, b.phone, b.notes, b.amountCents, b.method, b.method === "bank" ? "pending" : null, now, now
    );
    for (const s of b.slots) {
      this.sql.exec(`INSERT INTO booking_slots (booking_id, date, time) VALUES (?, ?, ?)`, b.id, s.date, s.time);
    }
    if (entry) this.sql.exec(`UPDATE waitlist SET booking_id = ?, updated_at = ? WHERE id = ?`, b.id, now, entry.id);
    return { ok: true };
  }

  // ---------- waitlist

  /** join a full class's waitlist; returns their place in line */
  joinWaitlist(w, offerable) {
    const k = `${w.date} ${w.time}`;
    const c = this.publicCounts(offerable)[k] || { reserved: 0 };
    const mine = this.sql.exec(`SELECT * FROM waitlist WHERE date = ? AND time = ? AND lower(email) = lower(?) AND status IN ('waiting','offered')`,
      w.date, w.time, w.email).toArray()[0];
    if (mine) return { ok: true, already: true, position: this.position(mine), entry: mine };
    if (c.reserved < CONFIG.capacity) return { ok: false, notFull: true };
    const now = Date.now();
    this.sql.exec(`INSERT INTO waitlist (id, date, time, name, email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?)`,
      w.id, w.date, w.time, w.name, w.email, now, now);
    const entry = this.sql.exec(`SELECT * FROM waitlist WHERE id = ?`, w.id).one();
    return { ok: true, position: this.position(entry), entry };
  }

  position(e) {
    return this.sql.exec(`SELECT COUNT(*) AS n FROM waitlist WHERE date = ? AND time = ? AND status = 'waiting' AND created_at <= ?`,
      e.date, e.time, e.created_at).one().n;
  }

  /**
   * expire old offers, then offer free spots to whoever is next in line.
   * deadlines: { "date time": latest moment an offer can run to } for classes still open
   * returns the new offers (to email)
   */
  processWaitlist(deadlines, offerMs) {
    const now = Date.now();
    this.sql.exec(`UPDATE waitlist SET status = 'expired', updated_at = ? WHERE status = 'offered' AND offered_until < ? AND NOT EXISTS (
      SELECT 1 FROM bookings b WHERE b.id = waitlist.booking_id AND b.status IN ('pending', 'confirmed'))`, now, now);
    const taken = this.counts();
    const offers = [];
    for (const [k, deadline] of Object.entries(deadlines)) {
      if (deadline - now < 15 * 60 * 1000) continue;  // too close to class to offer
      let free = CONFIG.capacity - (taken[k] || 0);
      if (free <= 0) continue;
      const [date, time] = k.split(" ");
      const next = this.sql.exec(`SELECT * FROM waitlist WHERE date = ? AND time = ? AND status = 'waiting' ORDER BY created_at LIMIT ?`,
        date, time, free).toArray();
      for (const e of next) {
        const until = Math.min(now + offerMs, deadline);
        const token = crypto.randomUUID().replace(/-/g, "");
        this.sql.exec(`UPDATE waitlist SET status = 'offered', token = ?, offered_until = ?, offer_emailed = 0, updated_at = ? WHERE id = ?`,
          token, until, now, e.id);
        offers.push({ ...e, status: "offered", token, offered_until: until });
      }
    }
    return offers;
  }

  /** offers whose email hasn't gone out (for retries) */
  unsentOffers() {
    return this.sql.exec(`SELECT * FROM waitlist WHERE status = 'offered' AND offer_emailed = 0 AND offered_until > ?`, Date.now()).toArray();
  }
  markOfferEmailed(id) { this.sql.exec(`UPDATE waitlist SET offer_emailed = 1 WHERE id = ?`, id); }

  claimInfo(token) {
    const e = this.sql.exec(`SELECT * FROM waitlist WHERE token = ?`, token).toArray()[0];
    if (!e) return null;
    const booked = e.booking_id && this.sql.exec(`SELECT status FROM bookings WHERE id = ?`, e.booking_id).toArray()[0];
    return { ...e, bookingStatus: booked ? booked.status : null };
  }

  removeWaitlist(id) {
    this.sql.exec(`UPDATE waitlist SET status = 'removed', updated_at = ? WHERE id = ? AND status IN ('waiting','offered')`, Date.now(), id);
  }

  waitlistRows(fromDate) {
    return this.sql.exec(`SELECT * FROM waitlist WHERE date >= ? AND status IN ('waiting','offered') ORDER BY date, time, created_at`, fromDate).toArray();
  }

  attachSession(id, sessionId) {
    this.sql.exec(`UPDATE bookings SET session_id = ?, updated_at = ? WHERE id = ?`, sessionId, Date.now(), id);
  }

  setStatus(id, status, onlyFrom) {
    const from = onlyFrom ? ` AND status IN (${onlyFrom.map(() => "?").join(",")})` : "";
    this.sql.exec(`UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?${from}`,
      status, Date.now(), id, ...(onlyFrom || []));
    return this.get(id);
  }

  confirm(id) {
    const b = this.setStatus(id, "confirmed", ["pending", "released"]);
    if (b && b.status === "confirmed") {
      this.sql.exec(`UPDATE waitlist SET status = 'booked', updated_at = ? WHERE booking_id = ? AND status IN ('offered','expired')`, Date.now(), id);
    }
    return b;
  }
  release(id) { return this.setStatus(id, "released", ["pending"]); }
  remove(id) { return this.setStatus(id, "removed", ["confirmed"]); }

  /** move one class of a paid booking to another class (no new charge) */
  move(id, from, to) {
    const b = this.get(id);
    if (!b || b.status !== "confirmed") return { ok: false, error: "couldn't find that booking" };
    const has = (x) => b.slots.some((s) => s.date === x.date && s.time === x.time);
    if (!has(from)) return { ok: false, error: "they aren't booked in that class anymore" };
    if (has(to)) return { ok: false, error: "they're already booked in that class" };
    if ((this.counts()[`${to.date} ${to.time}`] || 0) >= CONFIG.capacity) return { ok: false, error: "that class is full" };
    this.sql.exec(
      `UPDATE booking_slots SET date = ?, time = ? WHERE rowid =
         (SELECT rowid FROM booking_slots WHERE booking_id = ? AND date = ? AND time = ? LIMIT 1)`,
      to.date, to.time, id, from.date, from.time);
    this.sql.exec(`UPDATE bookings SET updated_at = ? WHERE id = ?`, Date.now(), id);
    return { ok: true };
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
      SELECT s.date, s.time, b.id, b.status, b.package, b.name, b.email, b.phone, b.notes, b.created_at, b.pay_method, b.bank_state, b.amount_cents
      FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
      WHERE s.date >= ? AND b.status IN ('pending', 'confirmed')
      ORDER BY s.date, s.time, b.created_at`, fromDate).toArray();
  }
}

const ledger = (env) => env.LEDGER.get(env.LEDGER.idFromName("ledger"));

// ---------------------------------------------------------------- stripe

function formEncode(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe(env, method, path, params) {
  const base = env.STRIPE_API_BASE || "https://api.stripe.com";
  const res = await fetch(`${base}/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      // pinned so a future stripe update can't change how these requests behave
      "Stripe-Version": "2026-09-30.endive"
    },
    body: params ? formEncode(params).toString() : undefined
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error((data.error && data.error.message) || `stripe ${res.status}`);
    err.stripe = data.error;
    throw err;
  }
  return data;
}

const isPaid = (s) => s.status === "complete" && (s.payment_status === "paid" || s.payment_status === "no_payment_required");
/** finished checkout: card paid, or bank payment started (it clears in a few business days) */
const isBooked = (s) => s.status === "complete";

/** look at a booking's stripe session and settle it if stripe has an answer */
async function settle(env, bookingId, sessionId) {
  const L = ledger(env);
  const s = await stripe(env, "GET", `checkout/sessions/${sessionId}`);
  if (isBooked(s)) {
    const b = await L.confirm(bookingId);
    if (b && b.pay_method === "bank" && isPaid(s)) await L.setBankState(bookingId, "cleared");
    return b;
  }
  if (s.status === "expired") return L.release(bookingId);
  return L.get(bookingId);
}

/** send the thank-you email for a booking, once */
async function thankYou(env, id) {
  if (!env.RESEND_API_KEY) return;
  const L = ledger(env);
  const b = await L.claimEmail(id);
  if (!b) return;
  try {
    const ok = await sendConfirmation(env, b, {
      packageLabel: CONFIG.packages[b.package].label,
      timeLabel
    });
    if (!ok) await L.unclaimEmail(id);   // the 10-minute check tries again
  } catch (err) {
    console.error("thank-you email failed", id, err.message);
    await L.unclaimEmail(id);
  }
}

/** give free spots to the next people in line, and email them */
async function runWaitlist(env) {
  const L = ledger(env);
  // WAITLIST_OFFER_MS only exists in local tests, to make offers expire quickly
  await L.processWaitlist(offerDeadlines(), Number(env.WAITLIST_OFFER_MS) || CONFIG.waitlist.offerHours * 3600 * 1000);
  for (const e of await L.unsentOffers()) {
    try {
      const ok = await sendEmail(env, e.email, buildWaitlistOffer(e, { timeLabel, bank: CONFIG.packages.single.bankCents / 100, card: CONFIG.packages.single.cardCents / 100 }));
      if (ok) await L.markOfferEmailed(e.id);
    } catch (err) {
      console.error("waitlist offer email failed", e.id, err.message);
    }
  }
}

// ---------------------------------------------------------------- http helpers

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS } });

const publicBooking = (b) => b && ({
  status: b.status,
  package: CONFIG.packages[b.package].label,
  amount: `$${(b.amount_cents / 100).toFixed(0)}`,
  name: b.name,
  email: b.email,
  classes: b.slots.map(slotLabel),
  location: CONFIG.location
});

function cleanText(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

// ---------------------------------------------------------------- api

async function availability(env) {
  const offerable = offerableKeys();
  const counts = await ledger(env).publicCounts(offerable);
  const classes = openClasses().map((c) => {
    const k = `${c.date} ${c.time}`, n = counts[k] || { reserved: 0, waiting: 0 };
    return {
      date: c.date,
      time: c.time,
      dateLabel: dateLabel(c.date),
      timeLabel: timeLabel(c.time),
      spotsLeft: Math.max(0, CONFIG.capacity - n.reserved),
      waiting: n.waiting,
      waitlistOpen: offerable.includes(k)      // too close to class to join otherwise
    };
  });
  return json({
    classes,
    capacity: CONFIG.capacity,
    location: CONFIG.location,
    packages: Object.fromEntries(Object.entries(CONFIG.packages).map(([k, p]) =>
      [k, { label: p.label, classes: p.classes, bank: p.bankCents / 100, card: p.cardCents / 100 }]))
  });
}

const PAUSED_MSG = "weekly classes are on pause for now. join the mailing list to hear when they're back.";
async function checkout(request, env) {
  if (CONFIG.paused) return json({ error: PAUSED_MSG }, 403);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad request" }, 400); }

  const claim = typeof body.claim === "string" && /^[a-f0-9]{32}$/.test(body.claim) ? body.claim : null;
  if (claim) body.package = "single";            // a waitlist spot is one class
  const pkg = CONFIG.packages[body.package] ? body.package : null;
  const name = cleanText(body.name, 100);
  const email = cleanText(body.email, 200);
  const phone = cleanText(body.phone, 30);
  const notes = cleanText(body.notes, 1000);
  if (!pkg) return json({ error: "pick single class or 4-class pack" }, 400);
  const method = body.method === "bank" ? "bank" : body.method === "card" ? "card" : null;
  if (!method) return json({ error: "choose how you'd like to pay" }, 400);
  if (!name) return json({ error: "we need your name" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "that email doesn't look right" }, 400);

  // slots must be real, open, and unique
  const open = new Set(openClasses().map((c) => `${c.date} ${c.time}`));
  const seen = new Set();
  const slots = [];
  for (const s of Array.isArray(body.slots) ? body.slots : []) {
    const key = `${s && s.date} ${s && s.time}`;
    if (!open.has(key)) return json({ error: "one of those classes isn't open for booking anymore. refresh and pick again" }, 409);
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
  const amountCents = method === "bank" ? p.bankCents : p.cardCents;
  const held = await L.hold({ id, pkg, slots, name, email, phone, notes, amountCents, method }, offerableKeys(), claim);
  if (held.claimError) {
    return json({ error: "that waitlist spot has expired or was already used. you can rejoin the waitlist anytime 💜" }, 409);
  }
  if (!held.ok) {
    return json({ error: `sorry, ${held.full.map(slotLabel).join(" and ")} just filled up. pick another?`, full: held.full }, 409);
  }

  // where stripe sends them back (defaults to the live site)
  let back = `${env.SITE_URL}/classes.html`;
  try {
    const u = new URL(body.returnUrl);
    if (u.protocol === "https:" || u.hostname === "localhost") back = u.origin + u.pathname;
  } catch { /* keep default */ }

  const what = `${CONFIG.className} at ${CONFIG.location}`;
  const when = slots.map(slotLabel).join(" | ");
  try {
    const session = await stripe(env, "POST", "checkout/sessions", {
      mode: "payment",
      customer_email: email,
      // card only or bank only (stripe's current name for this setting)
      allowed_payment_method_types: [method === "bank" ? "us_bank_account" : "card"],
      client_reference_id: id,
      expires_at: Math.floor(Date.now() / 1000) + CONFIG.holdMinutes * 60 + 60,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amountCents,
          product_data: { name: `just a weekly class: ${p.label}`, description: `${what} · ${when}` }
        }
      }],
      payment_intent_data: {
        description: `just a weekly class, ${p.label} (${method === "bank" ? "bank account" : "card"}): ${when}`,
        receipt_email: email,
        metadata: { booking_id: id, paid_by: method }
      },
      metadata: { booking_id: id, paid_by: method, classes: when.slice(0, 480) },
      custom_text: {
        submit: { message: `${method === "bank" ? "bank payments take a few business days to clear, and your spot is confirmed right away. " : ""}all class bookings are final and non-refundable. your spot${slots.length > 1 ? "s are" : " is"} held for ${CONFIG.holdMinutes} minutes while you check out 👑` }
      },
      success_url: `${back}?booked={CHECKOUT_SESSION_ID}#weekly-class`,
      cancel_url: `${back}?canceled=${id}#weekly-class`
    });
    await L.attachSession(id, session.id);
    return json({ url: session.url });
  } catch (err) {
    await L.release(id);
    console.error("stripe checkout failed", err.message);
    try { await L.logCheckoutError({ method, message: err.message }); } catch { /* never block the reply */ }
    if (method === "bank") {
      return json({ error: "paying by bank isn't available right now. please choose card, or try again later", detail: /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || "") ? err.message : undefined }, 502);
    }
    // in stripe test mode, show the real reason (helps while setting up)
    const testMode = /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || "");
    return json({
      error: "payment page didn't load. please try again in a minute",
      ...(testMode ? { detail: err.message } : {})
    }, 502);
  }
}

async function bookingStatus(url, env, ctx) {
  const sessionId = url.searchParams.get("session_id") || "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return json({ error: "bad session" }, 400);
  let s;
  try { s = await stripe(env, "GET", `checkout/sessions/${sessionId}`); } catch { return json({ error: "not found" }, 404); }
  const id = s.metadata && s.metadata.booking_id;
  if (!id) return json({ error: "not found" }, 404);
  const b = isBooked(s) ? await ledger(env).confirm(id) : await ledger(env).get(id);
  if (b && b.status === "confirmed") ctx.waitUntil(thankYou(env, id));
  return json(publicBooking(b));
}

async function releaseHold(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad request" }, 400); }
  const L = ledger(env);
  const b = await L.get(String(body.booking_id || ""));
  if (!b || b.status !== "pending") return json({ ok: true });
  if (!b.session_id) { await L.release(b.id); return json({ ok: true }); }
  // close the stripe page first so it can't be paid after we free the spot
  try { await stripe(env, "POST", `checkout/sessions/${b.session_id}/expire`); } catch { /* already done or expired */ }
  const after = await settle(env, b.id, b.session_id);
  await runWaitlist(env);
  return json({ ok: true, status: after && after.status });
}

// ---------------------------------------------------------------- waitlist (public)

async function joinWaitlist(request, env, ctx) {
  if (CONFIG.paused) return json({ error: PAUSED_MSG }, 403);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body._honey) return json({ ok: true, position: 1 });
  const name = cleanText(body.name, 100), email = cleanText(body.email, 200);
  const date = String(body.date || ""), time = String(body.time || "");
  if (!name) return json({ error: "we need your name" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "that email doesn't look right" }, 400);
  if (!offerableKeys().includes(`${date} ${time}`)) return json({ error: "this class isn't taking waitlist sign-ups anymore" }, 409);
  const r = await ledger(env).joinWaitlist({ id: crypto.randomUUID(), date, time, name, email }, offerableKeys());
  if (r.notFull) return json({ error: "good news: this class has a spot open, so you can book it right now!", notFull: true }, 409);
  if (!r.already) {
    ctx.waitUntil(sendEmail(env, email, buildWaitlistJoined({ ...r.entry, position: r.position }, { timeLabel })).catch(() => {}));
  }
  return json({ ok: true, position: r.position, already: !!r.already });
}

async function claimStatus(url, env) {
  const token = url.searchParams.get("token") || "";
  if (!/^[a-f0-9]{32}$/.test(token)) return json({ status: "invalid" });
  const e = await ledger(env).claimInfo(token);
  if (!e) return json({ status: "invalid" });
  const base = { date: e.date, time: e.time, dateLabel: dateLabel(e.date), timeLabel: timeLabel(e.time), name: e.name, email: e.email };
  if (e.status === "booked" || e.bookingStatus === "confirmed") return json({ status: "booked", ...base });
  if (e.status !== "offered" || e.offered_until < Date.now()) return json({ status: "expired", ...base });
  return json({ status: "valid", until: untilLabel(e.offered_until), ...base });
}

// ---------------------------------------------------------------- feedback form

async function submitFeedback(request, env) {
  const raw = await request.text();
  if (raw.length > 20000) return json({ error: "that's a lot of words! please shorten a little" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "bad request" }, 400); }
  if (body._honey) return json({ ok: true });               // bots fill hidden fields
  const r = cleanFeedback(body.answers);
  if (r.error) return json({ error: r.error }, 400);
  await ledger(env).addFeedback(r.answers);
  return json({ ok: true });
}

// ---------------------------------------------------------------- admin roster

function checkAdmin(request, env) {
  const h = request.headers.get("Authorization") || "";
  if (!env.ADMIN_PASSWORD || !h.startsWith("Basic ")) return false;
  let pass = "";
  try { pass = atob(h.slice(6)).split(":").slice(1).join(":"); } catch { return false; }
  const a = new TextEncoder().encode(pass);
  const b = new TextEncoder().encode(env.ADMIN_PASSWORD);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function adminPage(env, url) {
  const today = nowEastern().date;
  const L = ledger(env);
  const rows = await L.roster(today);
  const waitRows = await L.waitlistRows(today);
  const msg = (url.searchParams.get("msg") || "").slice(0, 200);
  const stripeErrors = await L.recentCheckoutErrors();
  const taken = await L.counts();   // class → spots used (paid + checking out + held for a waitlist offer)
  const mine = {};       // booking → its classes
  for (const r of rows) {
    const k = `${r.date} ${r.time}`;
    (mine[r.id] = mine[r.id] || new Set()).add(k);
  }
  const moveOptions = (p) => openClasses()
    .filter((o) => !mine[p.id].has(`${o.date} ${o.time}`))
    .map((o) => {
      const left = CONFIG.capacity - (taken[`${o.date} ${o.time}`] || 0);
      return `<option value="${o.date} ${o.time}"${left <= 0 ? " disabled" : ""}>${esc(slotLabel(o))}${left <= 0 ? " (full)" : ` (${left} left)`}</option>`;
    }).join("");
  const byClass = new Map();
  for (const c of openClasses().concat(rows.map((r) => ({ date: r.date, time: r.time })))) {
    const k = `${c.date} ${c.time}`;
    if (!byClass.has(k)) byClass.set(k, { date: c.date, time: c.time, people: [], waits: [] });
  }
  for (const r of rows) byClass.get(`${r.date} ${r.time}`).people.push(r);
  for (const w of waitRows) {
    const k = `${w.date} ${w.time}`;
    if (!byClass.has(k)) byClass.set(k, { date: w.date, time: w.time, people: [], waits: [] });
    byClass.get(k).waits.push(w);
  }
  const classes = [...byClass.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

  const cards = classes.map((c) => {
    const confirmed = c.people.filter((p) => p.status === "confirmed");
    const pending = c.people.length - confirmed.length;
    const list = confirmed.length
      ? `<ol>${confirmed.map((p) => `<li><strong>${esc(p.name)}</strong>
          <span>${esc(p.email)}${p.phone ? " · " + esc(p.phone) : ""} · ${esc(CONFIG.packages[p.package].label)} · $${(p.amount_cents / 100).toFixed(0)} ${p.pay_method === "bank" ? "bank" : "card"}${
            p.pay_method === "bank" && p.bank_state === "pending" ? ` <b class="bank">· bank payment clearing</b>` : ""}${
            p.pay_method === "bank" && p.bank_state === "late" ? ` <b class="late">· ⚠ bank payment hasn't cleared, check stripe</b>` : ""}</span>
          ${p.notes ? `<em>“${esc(p.notes)}”</em>` : ""}
          <details class="move"><summary>change class</summary>
            <form method="post" action="/admin/move">
              <input type="hidden" name="id" value="${esc(p.id)}">
              <input type="hidden" name="from" value="${esc(c.date + " " + c.time)}">
              <select name="to" aria-label="move to">${moveOptions(p)}</select>
              <button class="go">move</button>
            </form></details>
          <form method="post" action="/admin/remove" onsubmit="return confirm('remove this person? this frees their spot in every class of their booking (all 4 for a pack). refund them in stripe separately.')">
            <input type="hidden" name="id" value="${esc(p.id)}"><button>remove</button></form></li>`).join("")}</ol>`
      : `<p class="empty">no one yet</p>`;
    let pos = 0;
    const waits = c.waits.length ? `<div class="wl"><h3>waitlist · ${c.waits.length}</h3><ol>${c.waits.map((w) => {
      const state = w.status === "offered"
        ? `<b class="offer">spot offered · held until ${esc(untilLabel(w.offered_until))}</b>`
        : `#${++pos} in line`;
      return `<li><strong>${esc(w.name)}</strong><span>${esc(w.email)} · ${state}</span>
        <form method="post" action="/admin/waitlist/remove"><input type="hidden" name="id" value="${esc(w.id)}"><button>remove</button></form></li>`;
    }).join("")}</ol></div>` : "";
    return `<section><h2>${esc(slotLabel(c))} <small>${confirmed.length}/${CONFIG.capacity}${pending ? ` · ${pending} checking out` : ""}${c.waits.length ? ` · ${c.waits.length} waiting` : ""}</small></h2>${list}${waits}</section>`;
  }).join("");

  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>class roster · just a pilates princess</title><style>
body{font-family:Karla,Helvetica,Arial,sans-serif;background:#f2ecf9;color:#33224b;margin:0;padding:1.5rem;max-width:760px;margin-inline:auto}
h1{font-family:Georgia,serif;font-weight:600}h2{font-family:Georgia,serif;font-size:1.25rem;margin:0 0 .6rem}h2 small{font-family:Karla,sans-serif;font-size:.85rem;color:#c98b2d;margin-left:.4rem}
section{background:#fdfcfe;border-radius:14px;padding:1rem 1.2rem;margin-bottom:1rem;box-shadow:0 6px 18px rgba(51,34,75,.08)}
ol{margin:0;padding-left:1.3rem}li{margin:.45rem 0}li span{display:block;font-size:.85rem;color:#5a4678}li em{display:block;font-size:.85rem;color:#7b5ea7}
li form{display:inline}li button{font-size:.85rem;border:1px solid #cdb9e6;background:none;color:#a04545;border-radius:99px;padding:.45rem .95rem;min-height:36px;cursor:pointer;margin-top:.35rem}
details.move{display:inline-block;margin-right:.4rem}details.move summary{display:inline-flex;align-items:center;font-size:.85rem;color:#7b5ea7;border:1px solid #cdb9e6;border-radius:99px;padding:.45rem .95rem;min-height:36px;box-sizing:border-box;cursor:pointer;list-style:none;margin-top:.35rem}
details.move summary::-webkit-details-marker{display:none}details.move[open]{display:block;margin:.3rem 0}
details.move form{display:flex;gap:.5rem;margin-top:.5rem;align-items:center}details.move select{font:inherit;font-size:16px;padding:.5rem .6rem;min-height:40px;border-radius:10px;border:1px solid #cdb9e6;background:#fff;color:#33224b;flex:1;min-width:0}
li button.go{color:#fff;background:#33224b;border-color:#33224b;margin:0;min-height:40px;padding:.45rem 1.1rem}
.wl{margin-top:.9rem;padding-top:.7rem;border-top:1px dashed #cdb9e6}.wl h3{font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;color:#c98b2d;margin:0 0 .3rem}
.wl b.offer{color:#7b5ea7}li b.bank{color:#7b5ea7;font-weight:700}li b.late{color:#a04545}
.stripe-err{background:#fdf0f0;border-left:3px solid #a04545;border-radius:10px;padding:.7rem 1rem;margin-bottom:1rem}.stripe-err b{color:#a04545}.stripe-err p{margin:.35rem 0 0;font-size:.88rem;overflow-wrap:anywhere}.stripe-err .hint{color:#5a4678}
p.msg{background:#fdfcfe;border-left:3px solid #c98b2d;border-radius:8px;padding:.6rem .9rem;font-weight:700}
.empty{color:#9a8ab3;margin:0}p.note{color:#5a4678;font-size:.9rem}</style></head><body>
<p style="margin:0"><a href="/admin/feedback" style="color:#7b5ea7;font-weight:700;font-size:.9rem">feedback results →</a></p><h1>class roster 👑</h1>${msg ? `<p class="msg">${esc(msg)}</p>` : ""}${stripeErrors.length ? `<div class="stripe-err"><b>⚠ stripe refused ${stripeErrors.length === 1 ? "a checkout" : `${stripeErrors.length} checkouts`} in the last 3 days</b>${stripeErrors.map((e) => `<p>${esc(untilLabel(e.at))} · ${esc(e.method)}: “${esc(e.message)}”</p>`).join("")}<p class="hint">this is stripe's own reason. most fixes are in your stripe dashboard (account status, payment methods or your api key).</p></div>` : ""}<p class="note">paid bookings only. <b>change class</b> moves someone to another class at no charge (let them know the new time). <b>checking out</b> means someone is paying right now; their spot is held up to ${CONFIG.holdMinutes} min. when a full class frees up, the next person on its <b>waitlist</b> gets an email and the spot is held for them for up to ${CONFIG.waitlist.offerHours} hours.</p>
${cards}</body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

async function adminRemove(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("forbidden", { status: 403 });
  const form = await request.formData();
  await ledger(env).remove(String(form.get("id") || ""));
  await runWaitlist(env);
  return Response.redirect(new URL("/admin", request.url).toString(), 303);
}

async function adminWaitlistRemove(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("forbidden", { status: 403 });
  const form = await request.formData();
  await ledger(env).removeWaitlist(String(form.get("id") || ""));
  await runWaitlist(env);
  const back = new URL("/admin", request.url);
  back.searchParams.set("msg", "removed from the waitlist ✓");
  return Response.redirect(back.toString(), 303);
}

async function adminMove(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("forbidden", { status: 403 });
  const form = await request.formData();
  const parse = (v) => { const [date, time] = String(v || "").split(" "); return { date, time }; };
  const from = parse(form.get("from")), to = parse(form.get("to"));
  const open = openClasses().some((o) => o.date === to.date && o.time === to.time);
  let msg;
  if (!open) msg = "that class isn't open for booking";
  else {
    const r = await ledger(env).move(String(form.get("id") || ""), from, to);
    msg = r.ok ? `moved from ${slotLabel(from)} to ${slotLabel(to)} ✓` : r.error;
    if (r.ok) await runWaitlist(env);
  }
  const back = new URL("/admin", request.url);
  back.searchParams.set("msg", msg);
  return Response.redirect(back.toString(), 303);
}

// ---------------------------------------------------------------- entry

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    try {
      if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

      if (pathname === "/api/availability" && request.method === "GET") return await availability(env);
      if (pathname === "/api/checkout" && request.method === "POST") return await checkout(request, env);
      if (pathname === "/api/booking" && request.method === "GET") return await bookingStatus(url, env, ctx);
      if (pathname === "/api/release" && request.method === "POST") return await releaseHold(request, env);
      if (pathname === "/api/waitlist" && request.method === "POST") return await joinWaitlist(request, env, ctx);
      if (pathname === "/api/claim" && request.method === "GET") return await claimStatus(url, env);
      if (pathname === "/api/feedback/form" && request.method === "GET") return json(FEEDBACK_FORM);
      if (pathname === "/api/feedback" && request.method === "POST") return await submitFeedback(request, env);

      if (pathname === "/admin" || pathname.startsWith("/admin/")) {
        if (!checkAdmin(request, env)) {
          return new Response("roster is password protected", {
            status: 401, headers: { "WWW-Authenticate": 'Basic realm="class roster", charset="UTF-8"' }
          });
        }
        if (pathname === "/admin" && request.method === "GET") return await adminPage(env, url);
        if (pathname === "/admin/remove" && request.method === "POST") return await adminRemove(request, env);
        if (pathname === "/admin/move" && request.method === "POST") return await adminMove(request, env);
        if (pathname === "/admin/waitlist/remove" && request.method === "POST") return await adminWaitlistRemove(request, env);
        if (pathname === "/admin/feedback") {
          return new Response(resultsPage(await ledger(env).feedbackRows()),
            { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
        if (pathname === "/admin/feedback.csv") {
          return new Response(resultsCsv(await ledger(env).feedbackRows()), { headers: {
            "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="feedback.csv"', "Cache-Control": "no-store" } });
        }
      }

      if (pathname === "/") return Response.redirect(`${env.SITE_URL}/classes.html`, 302);
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: "something went wrong. please try again" }, 500);
    }
  },

  // every 10 minutes: settle bookings stuck in "pending"
  async scheduled(event, env, ctx) {
    const L = ledger(env);
    for (const b of await L.pending()) {
      try {
        if (!b.session_id) {
          if (Date.now() - b.created_at > 5 * 60 * 1000) await L.release(b.id);
          continue;
        }
        await settle(env, b.id, b.session_id);
      } catch (err) {
        console.error("settle failed", b.id, err.message);
      }
    }
    // bank payments: mark cleared, or flag ones that never arrived
    for (const b of await L.bankPending()) {
      try {
        const s = await stripe(env, "GET", `checkout/sessions/${b.session_id}`);
        if (isPaid(s)) await L.setBankState(b.id, "cleared");
        else if (b.bank_state !== "late" && Date.now() - b.created_at > CONFIG.bankClearDays * 86400000) await L.setBankState(b.id, "late");
      } catch (err) { console.error("bank check failed", b.id, err.message); }
    }
    // send any thank-you emails that haven't gone out yet
    for (const b of await L.unemailed()) await thankYou(env, b.id);
    // expire old waitlist offers, offer free spots, retry offer emails
    try { await runWaitlist(env); } catch (err) { console.error("waitlist failed", err.message); }
  }
};
