/* just a pilates princess — weekly class booking (classes.html)
 *
 * the schedule, prices and class size live on the booking server:
 *   worker/src/config.js   ← edit that file to skip a saturday, change times, etc.
 *
 * this file just draws the calendar, sends people to stripe to pay, and shows
 * "you're booked" when they come back. BOOKING_API is the booking server's
 * address; leave it empty (or add ?demo=1 to the url) for a pretend preview.
 */
const BOOKING_API = "https://justapilatesprincess-booking.justapilatesprincess.workers.dev";

(function () {
  const form = document.getElementById("class-form");
  if (!form) return;

  const params = new URLSearchParams(location.search);
  const DEMO = !BOOKING_API || params.has("demo") || location.protocol === "file:";
  const MONTHS = ["january", "february", "march", "april", "may", "june", "july",
    "august", "september", "october", "november", "december"];

  // ---------- elements ----------
  const $ = (id) => document.getElementById(id);
  const cal = $("class-cal"), calTitle = $("cal-title"), calPrev = $("cal-prev"), calNext = $("cal-next");
  const timesBox = $("class-times"), timesHint = $("times-hint");
  const picked = $("picked"), pickedHead = $("picked-head"), pickedList = $("picked-list");
  const pickTitle = $("pick-title"), summary = $("class-summary");
  const submitBtn = $("class-submit"), formError = $("class-form-error"), banner = $("class-banner");
  const done = $("class-done");

  // ---------- state ----------
  let data = null;               // availability from the server
  let demoBooking = null;
  let monthIdx = 0;
  const state = { pkg: null, method: null, day: null, slots: [], claim: null, waitFor: null, joined: {} }; // slots: [{date, time}]
  const priceOf = (pkg, method) => data.packages[pkg][method];
  const wlPanel = $("waitlist-panel");

  const key = (s) => `${s.date} ${s.time}`;
  const classOf = (s) => data.classes.find((c) => key(c) === key(s));
  const label = (s) => { const c = classOf(s); return c ? `${c.dateLabel} · ${c.timeLabel}` : key(s); };
  const needed = () => (state.pkg && data ? data.packages[state.pkg].classes : 1);

  // ---------- server (or demo) ----------
  async function api(path, opts) {
    if (DEMO) return demoApi(path, opts);
    const res = await fetch(BOOKING_API + path, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(body.error || "request failed"); e.body = body; throw e; }
    return body;
  }

  function demoApi(path, opts) {
    // a pretend schedule so the page can be previewed before the server exists
    const pad = (n) => String(n).padStart(2, "0");
    const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const classes = [];
    for (let i = 0; i < 4; i++) {
      const t = new Date(Date.UTC(2027, 0, 2 + i * 7));
      const date = `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
      const dl = `sat, ${MON[t.getUTCMonth()]} ${t.getUTCDate()}`;
      classes.push({ date, time: "10:00", dateLabel: dl, timeLabel: "10:00 am", spotsLeft: i === 1 ? 0 : 6 - (i % 4), waiting: i === 1 ? 2 : 0, waitlistOpen: true });
      classes.push({ date, time: "11:00", dateLabel: dl, timeLabel: "11:00 am", spotsLeft: 6 - (i % 3), waiting: 0, waitlistOpen: true });
    }
    const avail = {
      classes, capacity: 6, location: "blnd studio · 460 harrison ave, suite c20, boston (south end)",
      packages: { single: { label: "single class", classes: 1, bank: 30, card: 32 }, pack: { label: "4-class pack", classes: 4, bank: 100, card: 104 } }
    };
    if (path.startsWith("/api/availability")) return Promise.resolve(avail);
    if (path.startsWith("/api/waitlist")) {
      const b = JSON.parse(opts.body);
      const c = classes.find((x) => x.date === b.date && x.time === b.time);
      return Promise.resolve({ ok: true, position: (c ? c.waiting : 0) + 1 });
    }
    if (path.startsWith("/api/claim")) {
      const c = classes.find((x) => x.spotsLeft === 0);
      return Promise.resolve({ status: "valid", date: c.date, time: c.time, dateLabel: c.dateLabel, timeLabel: c.timeLabel,
        name: "Maya Patel", email: "maya@example.com", until: "9:30 pm on fri, jan 8" });
    }
    if (path.startsWith("/api/checkout")) {
      demoBooking = JSON.parse(opts.body);
      return Promise.resolve({ url: null });
    }
    if (path.startsWith("/api/booking")) {
      const b = demoBooking || {};
      const lab = (s) => { const c = classes.find((x) => x.date === s.date && x.time === s.time); return c ? `${c.dateLabel} · ${c.timeLabel}` : ""; };
      return Promise.resolve({
        status: "confirmed", package: avail.packages[b.package || "single"].label,
        amount: "$" + avail.packages[b.package || "single"][b.method || "card"], name: b.name || "princess",
        email: b.email || "you@example.com", classes: (b.slots || []).map(lab), location: avail.location
      });
    }
    return Promise.resolve({ ok: true });
  }

  // ---------- calendar ----------
  function saturdays() {
    return [...new Set(data.classes.map((c) => c.date))];
  }
  function months() {
    return [...new Set(saturdays().map((d) => d.slice(0, 7)))];
  }

  function renderCalendar() {
    cal.innerHTML = "";
    const ms = months();
    if (!ms.length) {
      calTitle.textContent = "no classes open right now";
      calPrev.disabled = calNext.disabled = true;
      return;
    }
    monthIdx = Math.min(monthIdx, ms.length - 1);
    const [y, m] = ms[monthIdx].split("-").map(Number);
    calTitle.textContent = `${MONTHS[m - 1]} ${y}`;
    calPrev.disabled = monthIdx === 0;
    calNext.disabled = monthIdx === ms.length - 1;

    ["s", "m", "t", "w", "t", "f", "s"].forEach((d, i) => {
      const h = document.createElement("span");
      h.className = "cal-dow" + (i === 6 ? " is-sat" : "");
      h.textContent = d;
      h.setAttribute("aria-hidden", "true");
      cal.appendChild(h);
    });
    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let i = 0; i < firstDow; i++) cal.appendChild(document.createElement("span"));

    const sats = new Set(saturdays());
    for (let d = 1; d <= daysIn; d++) {
      const date = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!sats.has(date)) {
        const s = document.createElement("span");
        s.className = "cal-day";
        s.textContent = d;
        s.setAttribute("aria-hidden", "true");
        cal.appendChild(s);
        continue;
      }
      const dayClasses = data.classes.filter((c) => c.date === date);
      const full = dayClasses.every((c) => c.spotsLeft <= 0);
      const chosen = state.slots.some((s) => s.date === date);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cal-day is-open" + (state.day === date ? " is-selected" : "") +
        (chosen ? " is-chosen" : "") + (full ? " is-full" : "");
      b.textContent = d;
      b.setAttribute("aria-pressed", String(state.day === date));
      b.setAttribute("aria-label", `saturday, ${MONTHS[m - 1]} ${d}${full ? " (full)" : ""}${chosen ? " (picked)" : ""}`);
      b.addEventListener("click", () => { if (state.claim) return; state.day = date; state.waitFor = null; render(); });
      cal.appendChild(b);
    }
  }

  calPrev.addEventListener("click", () => { monthIdx--; renderCalendar(); });
  calNext.addEventListener("click", () => { monthIdx++; renderCalendar(); });

  // ---------- times for the selected saturday ----------
  function renderTimes() {
    timesBox.innerHTML = "";
    if (!state.day) {
      timesHint.textContent = data && data.classes.length ? "tap a saturday to see times" : "";
      return;
    }
    let dayClasses = data.classes.filter((c) => c.date === state.day);
    if (state.claim) dayClasses = dayClasses.filter((c) => key(c) === key(state.claim));
    if (!dayClasses.length) { timesHint.textContent = ""; renderWaitlist(); return; }
    timesHint.textContent = state.claim ? `${dayClasses[0].dateLabel} · held for you` : `${dayClasses[0].dateLabel} · pick a time`;
    dayClasses.forEach((c) => {
      const on = state.slots.some((s) => key(s) === key(c));
      const full = c.spotsLeft <= 0 && !on && !state.claim;
      const joined = state.joined[key(c)];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip time-chip" + (on ? " is-selected" : "") + (full ? " is-full" : "") +
        (state.waitFor && key(state.waitFor) === key(c) ? " is-waitfor" : "");
      b.setAttribute("aria-pressed", String(on));
      const t = document.createElement("span");
      t.textContent = c.timeLabel;
      const sp = document.createElement("small");
      sp.textContent = state.claim ? "your spot 👑"
        : joined ? `full · you're #${joined} in line`
        : full ? (c.waitlistOpen ? "full · join waitlist" : "full")
        : c.spotsLeft === 1 ? "1 spot left" : `${c.spotsLeft} spots left`;
      b.append(t, sp);
      if (full && (!c.waitlistOpen || joined)) b.disabled = true;
      b.addEventListener("click", () => {
        if (state.claim) return;
        if (full) { state.waitFor = { date: c.date, time: c.time }; render(); return; }
        state.waitFor = null;
        toggleSlot(c);
      });
      timesBox.appendChild(b);
    });
    renderWaitlist();
  }

  // ---------- waitlist for a full class ----------
  function renderWaitlist() {
    if (!wlPanel) return;
    const c = state.waitFor && data.classes.find((x) => key(x) === key(state.waitFor));
    if (!c || state.claim) { wlPanel.hidden = true; wlPanel.innerHTML = ""; return; }
    wlPanel.hidden = false;
    wlPanel.innerHTML = "";
    const h = document.createElement("p");
    h.className = "wl-title";
    h.textContent = `${c.dateLabel} · ${c.timeLabel} is full`;
    const p = document.createElement("p");
    p.className = "wl-note";
    p.textContent = `join the waitlist${c.waiting ? ` (${c.waiting} ahead of you)` : ""} and if a spot opens, you'll get an email with a link to claim it. it's held just for you for a little while. nothing to pay unless you claim it.`;
    const row = document.createElement("div");
    row.className = "wl-row";
    const mk = (type, ph, auto, from) => {
      const i = document.createElement("input");
      i.type = type; i.placeholder = ph; i.autocomplete = auto; i.required = true;
      i.value = form.elements[from].value;
      i.setAttribute("aria-label", ph);
      return i;
    };
    const nm = mk("text", "your name", "name", "name"), em = mk("email", "your email", "email", "email");
    const go = document.createElement("button");
    go.type = "button";
    go.className = "btn btn-solid wl-go";
    go.textContent = "join the waitlist";
    const err = document.createElement("p");
    err.className = "pick-error"; err.hidden = true;
    const close = document.createElement("button");
    close.type = "button"; close.className = "wl-close"; close.textContent = "never mind";
    close.addEventListener("click", () => { state.waitFor = null; render(); });
    go.addEventListener("click", async () => {
      err.hidden = true;
      if (!nm.value.trim()) { err.textContent = "we need your name"; err.hidden = false; nm.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.value.trim())) { err.textContent = "that email doesn't look right"; err.hidden = false; em.focus(); return; }
      go.disabled = true; go.textContent = "joining…";
      try {
        const r = await api("/api/waitlist", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: c.date, time: c.time, name: nm.value.trim(), email: em.value.trim() }) });
        state.joined[key(c)] = r.position;
        if (!form.elements["name"].value) form.elements["name"].value = nm.value.trim();
        if (!form.elements["email"].value) form.elements["email"].value = em.value.trim();
        wlPanel.innerHTML = "";
        const ok = document.createElement("p");
        ok.className = "wl-done";
        ok.textContent = `you're on the waitlist for ${c.dateLabel} · ${c.timeLabel} (#${r.position} in line). if a spot opens, i'll email ${em.value.trim()} a link to claim it 💜`;
        wlPanel.appendChild(ok);
        state.waitFor = null;
        renderTimes();
        wlPanel.hidden = false;
        wlPanel.appendChild(ok);
      } catch (e) {
        go.disabled = false; go.textContent = "join the waitlist";
        err.textContent = e.message; err.hidden = false;
        if (e.body && e.body.notFull) { state.waitFor = null; await load(); }
      }
    });
    row.append(nm, em);
    wlPanel.append(h, p, row, go, close, err);
  }

  function toggleSlot(c) {
    clearErr("slots");
    const i = state.slots.findIndex((s) => key(s) === key(c));
    if (i >= 0) {
      state.slots.splice(i, 1);
    } else if (needed() === 1) {
      state.slots = [{ date: c.date, time: c.time }];
    } else if (state.slots.length >= needed()) {
      showErr("slots", `you've picked all ${needed()}. tap ✕ on one below to swap it out`);
      return;
    } else {
      state.slots.push({ date: c.date, time: c.time });
      state.slots.sort((a, b) => key(a).localeCompare(key(b)));
      // after picking, hop to the next saturday so picking 4 is quick
      if (state.slots.length < needed()) {
        const next = saturdays().find((d) => d > c.date && !state.slots.some((s) => s.date === d) &&
          data.classes.some((x) => x.date === d && x.spotsLeft > 0));
        if (next) {
          state.day = next;
          monthIdx = months().indexOf(next.slice(0, 7));
        }
      }
    }
    render();
  }

  // ---------- picked list + summary ----------
  function renderPicked() {
    const n = needed();
    pickTitle.textContent = state.pkg === "pack" ? `pick your ${n} classes` : "pick your class";
    if (!state.slots.length) {
      picked.hidden = true;
    } else {
      picked.hidden = false;
      pickedHead.textContent = n > 1 ? `your classes · ${state.slots.length} of ${n}` : "your class";
      pickedList.innerHTML = "";
      state.slots.forEach((s) => {
        const li = document.createElement("li");
        const span = document.createElement("span");
        span.textContent = label(s);
        const x = document.createElement("button");
        x.type = "button";
        x.className = "picked-x";
        x.textContent = "✕";
        x.setAttribute("aria-label", `remove ${label(s)}`);
        x.addEventListener("click", () => {
          state.slots = state.slots.filter((o) => key(o) !== key(s));
          clearErr("slots");
          render();
        });
        if (state.claim) li.append(span); else li.append(span, x);
        pickedList.appendChild(li);
      });
      for (let i = state.slots.length; i < n; i++) {
        const li = document.createElement("li");
        li.className = "is-empty";
        li.textContent = `class ${i + 1}: pick a saturday & time above`;
        pickedList.appendChild(li);
      }
    }

    if (!state.pkg || state.slots.length !== n) {
      summary.hidden = true;
      return;
    }
    const p = data.packages[state.pkg];
    summary.hidden = false;
    summary.innerHTML = "";
    const line = document.createElement("span");
    line.textContent = n > 1 ? `${p.label} · ${n} classes` : `${p.label} · ${label(state.slots[0])}`;
    const due = document.createElement("strong");
    due.textContent = state.method
      ? `$${p[state.method]} today, ${state.method === "bank" ? "paying by bank" : "by card"}`
      : `$${p.bank} by bank or $${p.card} by card`;
    summary.append(line, due);
  }

  function renderPayPrices() {
    if (!data) return;
    const pkg = state.pkg || "single";
    form.querySelectorAll("[data-price]").forEach((el) => { el.textContent = `$${priceOf(pkg, el.dataset.price)}`; });
    const lead = $("pay-lead");
    if (lead) lead.textContent = `$${priceOf(pkg, "card")} by card, or $${priceOf(pkg, "bank")} if you pay by bank`;
  }

  function render() {
    renderPayPrices();
    renderCalendar();
    renderTimes();
    renderPicked();
  }

  // ---------- package ----------
  form.querySelectorAll('input[name="package"]').forEach((r) => {
    r.addEventListener("change", () => {
      state.pkg = r.value;
      clearErr("package");
      clearErr("slots");
      if (state.slots.length > needed()) state.slots = state.slots.slice(0, needed());
      render();
    });
  });

  // ---------- payment method ----------
  form.querySelectorAll('input[name="method"]').forEach((r) => {
    r.addEventListener("change", () => { state.method = r.value; clearErr("method"); renderPicked(); });
  });

  // ---------- errors ----------
  function showErr(which, text) { const el = $(`err-${which}`); el.textContent = text; el.hidden = false; }
  function clearErr(which) { const el = $(`err-${which}`); el.textContent = ""; el.hidden = true; }
  function showBanner(text) { banner.textContent = text; banner.hidden = !text; }

  // ---------- submit → stripe ----------
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    formError.hidden = true;
    if (!data) return;

    let firstBad = null;
    if (!state.pkg) { showErr("package", "choose single class or 4-class pack"); firstBad = $("pkg-fieldset"); }
    else if (state.slots.length !== needed()) {
      const left = needed() - state.slots.length;
      showErr("slots", needed() > 1 ? `pick ${left} more class${left > 1 ? "es" : ""} for your pack` : "pick a saturday and time");
      firstBad = cal;
    }
    if (!firstBad && !state.method) { showErr("method", "choose bank account or card"); firstBad = $("pay-fieldset"); }
    if (firstBad) { firstBad.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (!form.reportValidity()) return;

    submitBtn.disabled = true;
    submitBtn.textContent = "opening secure checkout…";
    try {
      const res = await api("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          package: state.pkg,
          method: state.method,
          slots: state.slots,
          name: form.elements["name"].value.trim(),
          email: form.elements["email"].value.trim(),
          phone: form.elements["phone"].value.trim(),
          notes: form.elements["notes"].value.trim(),
          returnUrl: location.origin + location.pathname,
          claim: state.claim ? state.claim.token : undefined
        })
      });
      if (DEMO) { showDemoCheckout(); return; }
      location.href = res.url;
    } catch (err) {
      formError.textContent = err.message + (err.body && err.body.detail ? ` (${err.body.detail})` : "");
      formError.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = "continue to payment →";
      if (err.body && err.body.full) await load(); // refresh spots
    }
  });

  // ---------- preview only: a stand-in for stripe's checkout page ----------
  function showDemoCheckout() {
    const p = data.packages[state.pkg];
    let box = $("demo-checkout");
    if (!box) {
      box = document.createElement("div");
      box.id = "demo-checkout";
      box.className = "booking-form demo-checkout";
      form.parentNode.insertBefore(box, form);
    }
    const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const email = form.elements["email"].value.trim();
    box.innerHTML = `
      <p class="form-banner">✨ preview: on your live site, this step is stripe's secure checkout page. nothing is charged here.</p>
      <span class="demo-step">last step · payment</span>
      <h3>secure checkout</h3>
      <div class="demo-order">
        <div class="demo-line"><span>just a weekly class: ${esc(p.label)}</span><strong>$${p[state.method]}</strong></div>
        <ul>${state.slots.map((sl) => `<li>${esc(label(sl))}</li>`).join("")}</ul>
        <div class="demo-line demo-total"><span>total due today${state.method === "bank" ? " (from your bank)" : ""}</span><strong>$${p[state.method]}</strong></div>
      </div>
      <div class="field"><label>email</label><input type="email" value="${esc(email)}" disabled></div>
      <div class="field"><label>${state.method === "bank" ? "bank account" : "card"}</label><input type="text" value="${state.method === "bank" ? "checking ····6789 (you'd log in to your bank here)" : "4242 4242 4242 4242 · 12/30 · 123"}" disabled></div>
      <p class="demo-note">all class bookings are final and non-refundable. your spot${state.slots.length > 1 ? "s are" : " is"} held for 30 minutes while you check out 👑</p>
      <button type="button" class="btn btn-solid" id="demo-pay">pay $${p[state.method]}</button>
      <button type="button" class="btn btn-ghost" id="demo-back">← back (cancel checkout)</button>`;
    form.hidden = true;
    box.hidden = false;
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    $("demo-pay").addEventListener("click", async () => { box.hidden = true; await showBooked("cs_demo"); });
    $("demo-back").addEventListener("click", () => {
      box.hidden = true;
      form.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = "continue to payment →";
      showBanner("no worries, checkout was canceled and you weren't charged. pick again whenever you're ready. (✨ preview mode)");
      form.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // ---------- coming back from stripe ----------
  async function showBooked(sessionId) {
    form.hidden = true;
    done.hidden = false;
    $("done-title").textContent = "checking your payment…";
    try {
      let b = await api(`/api/booking?session_id=${encodeURIComponent(sessionId)}`);
      // stripe can take a moment to mark it paid
      for (let i = 0; i < 4 && b.status === "pending"; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        b = await api(`/api/booking?session_id=${encodeURIComponent(sessionId)}`);
      }
      if (b.status !== "confirmed") throw new Error("not confirmed");
      $("done-title").textContent = `you're booked, ${b.name.split(" ")[0].toLowerCase()}!`;
      $("done-sub").textContent = `${b.package} · ${b.amount} paid. your receipt is on its way to ${b.email}.`;
      const ul = $("done-classes");
      ul.innerHTML = "";
      b.classes.forEach((c) => { const li = document.createElement("li"); li.textContent = c; ul.appendChild(li); });
      $("done-where").textContent = `📍 ${b.location}. see you there, pilates princess 💜`;
    } catch (err) {
      $("done-title").textContent = "almost there…";
      $("done-sub").textContent = "we couldn't confirm your payment just yet. if you were charged, you're booked, and " +
        "your receipt will arrive by email. questions? justapilatesprincess@gmail.com";
    }
    done.scrollIntoView({ behavior: "smooth", block: "start" });
    $("done-title").focus();
  }

  $("book-another").addEventListener("click", async (e) => {
    e.preventDefault();
    state.slots = [];
    submitBtn.disabled = false;
    submitBtn.textContent = "continue to payment →";
    done.hidden = true;
    form.hidden = false;
    await load();
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  // ---------- load ----------
  async function load() {
    try {
      data = await api("/api/availability");
      if (state.day && !data.classes.some((c) => c.date === state.day)) state.day = null;
      state.slots = state.slots.filter((s) => { const c = classOf(s); return c && c.spotsLeft > 0; });
      // open on the first saturday that still has room, so times show right away
      if (!state.day) {
        const first = data.classes.find((c) => c.spotsLeft > 0);
        if (first) { state.day = first.date; monthIdx = months().indexOf(first.date.slice(0, 7)); }
      }
      if (!data.classes.length) timesHint.textContent = "new classes are posted soon. check back, princess 👑";
      render();
    } catch (err) {
      calTitle.textContent = "classes couldn't load";
      timesHint.innerHTML = 'refresh to try again, or email <a href="mailto:justapilatesprincess@gmail.com">justapilatesprincess@gmail.com</a> to book.';
      submitBtn.disabled = true;
    }
  }

  // ---------- a "claim your spot" link from a waitlist email ----------
  async function startClaim(token) {
    let c;
    try { c = await api(`/api/claim?token=${encodeURIComponent(token)}`); } catch { return; }
    if (c.status === "booked") { showBanner(`you're already booked for ${c.dateLabel} · ${c.timeLabel}. see you there, princess 👑`); return; }
    if (c.status !== "valid") {
      showBanner("this waitlist spot has expired or was already claimed, so it went to the next person. you can rejoin the waitlist anytime 💜");
      return;
    }
    state.claim = { token, date: c.date, time: c.time };
    state.pkg = "single";
    form.querySelectorAll('input[name="package"]').forEach((r) => { r.checked = r.value === "single"; r.disabled = r.value !== "single"; });
    state.slots = [{ date: c.date, time: c.time }];
    state.day = c.date;
    monthIdx = Math.max(0, months().indexOf(c.date.slice(0, 7)));
    if (!form.elements["name"].value) form.elements["name"].value = c.name;
    if (!form.elements["email"].value) form.elements["email"].value = c.email;
    // their class may be hidden as "full" to everyone else; make sure it's on the calendar
    if (!data.classes.some((x) => key(x) === key(c))) data.classes.push({ ...c, spotsLeft: 0, waiting: 0, waitlistOpen: false });
    showBanner(`a spot opened up for you in ${c.dateLabel} · ${c.timeLabel}! it's held just for you until ${c.until}. finish booking below 💜`);
    render();
  }

  (async function start() {
    const booked = params.get("booked");
    const canceled = params.get("canceled");
    // tidy the url so a refresh doesn't repeat any of this
    if (booked || canceled) history.replaceState(null, "", location.pathname + (DEMO && BOOKING_API ? "?demo=1" : "") + "#weekly-class");

    if (booked) await showBooked(booked);
    if (canceled) {
      try { await api("/api/release", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ booking_id: canceled }) }); } catch { /* the 10-minute cleanup will catch it */ }
      showBanner("no worries, checkout was canceled and you weren't charged. pick again whenever you're ready.");
    }
    if (DEMO) showBanner((banner.textContent ? banner.textContent + " " : "") + "✨ preview mode: try a booking start to finish, including a pretend checkout. nothing is charged.");
    await load();
    const claim = params.get("claim");
    if (claim && !booked) await startClaim(claim);
  })();
})();
