/* just a pilates princess — weekly class booking (contact.html)
 *
 * ✏️  EDIT HERE — everything about the weekly class lives in CLASS_CONFIG:
 *   - firstClass:  the first saturday (yyyy-mm-dd)
 *   - weeksAhead:  how many saturdays people can see & book at once
 *   - times:       the class times (24h "hh:mm" + how it's shown)
 *   - skipDates:   saturdays with no class (holidays, travel…) — add "yyyy-mm-dd"
 *   - packages:    names + prices
 *   - zelle:       where payments go
 *
 * how it works: the booking is emailed to you through FormSubmit (same as the
 * private-session form), then the visitor sees zelle instructions with the exact
 * amount + memo. you match the zelle payment to the booking email and send a
 * confirmation. this is a static site, so there's no live "spots left" count
 * and 4-pack credits are tracked by you.
 */

const CLASS_CONFIG = {
  firstClass: "2027-01-02",
  weeksAhead: 8,
  times: [
    { value: "10:00", label: "10:00 am" },
    { value: "11:00", label: "11:00 am" }
  ],
  skipDates: [
    // "2027-02-13",
  ],
  location: "blnd studio · newton highlands",
  className: "mat pilates",
  packages: {
    single: { label: "single class", price: 30 },
    pack:   { label: "4-class pack", price: 100 },
    credit: { label: "using a class from my 4-pack", price: 0 }
  },
  zelle: {
    display: "(732) 402-4395",
    copy: "7324024395"
  },
  formEndpoint: "https://formsubmit.co/ajax/justapilatesprincess@gmail.com"
};

(function () {
  const form = document.getElementById("class-form");
  if (!form) return;

  const MONTHS = ["january", "february", "march", "april", "may", "june", "july",
    "august", "september", "october", "november", "december"];
  const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

  // ---------- date helpers (all dates are "yyyy-mm-dd" strings, eastern time) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const toKey = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const parseKey = (k) => k.split("-").map(Number);
  const utc = (k) => { const [y, m, d] = parseKey(k); return new Date(Date.UTC(y, m - 1, d)); };
  const addDays = (k, n) => { const t = utc(k); t.setUTCDate(t.getUTCDate() + n); return toKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
  const shortDate = (k) => { const [, m, d] = parseKey(k); return `sat, ${MONTHS[m - 1].slice(0, 3)} ${d}`; };

  function nowEastern() {
    const parts = {};
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date()).forEach((p) => { parts[p.type] = p.value; });
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }

  // a class can be booked until it starts
  function openTimes(dateKey) {
    const now = nowEastern();
    if (dateKey < now.date) return [];
    if (dateKey > now.date) return CLASS_CONFIG.times;
    return CLASS_CONFIG.times.filter((t) => t.value > now.time);
  }

  function availableSaturdays() {
    const today = nowEastern().date;
    let start = CLASS_CONFIG.firstClass;
    // jump forward to the first saturday that's today or later
    while (start < today) start = addDays(start, 7);
    const out = [];
    for (let i = 0; i < CLASS_CONFIG.weeksAhead; i++) {
      const k = addDays(start, i * 7);
      if (!CLASS_CONFIG.skipDates.includes(k) && openTimes(k).length) out.push(k);
    }
    return out;
  }

  // ---------- state ----------
  const dates = availableSaturdays();
  const state = { date: null, time: null, pkg: null };

  // ---------- calendar ----------
  const cal = document.getElementById("class-cal");
  const calTitle = document.getElementById("cal-title");
  const calPrev = document.getElementById("cal-prev");
  const calNext = document.getElementById("cal-next");
  const timesBox = document.getElementById("class-times");
  const timesHint = document.getElementById("times-hint");

  const monthsWithClasses = [...new Set(dates.map((k) => k.slice(0, 7)))];
  let monthIdx = 0;

  function renderCalendar() {
    cal.innerHTML = "";
    if (!monthsWithClasses.length) {
      calTitle.textContent = "no classes open right now";
      calPrev.disabled = calNext.disabled = true;
      return;
    }
    const [y, m] = monthsWithClasses[monthIdx].split("-").map(Number);
    calTitle.textContent = `${MONTHS[m - 1]} ${y}`;
    calPrev.disabled = monthIdx === 0;
    calNext.disabled = monthIdx === monthsWithClasses.length - 1;

    ["s", "m", "t", "w", "t", "f", "s"].forEach((d, i) => {
      const h = document.createElement("span");
      h.className = "cal-dow" + (i === 6 ? " is-sat" : "");
      h.textContent = d;
      h.setAttribute("aria-hidden", "true");
      cal.appendChild(h);
    });

    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let i = 0; i < firstDow; i++) cal.appendChild(document.createElement("span"));

    for (let d = 1; d <= daysInMonth; d++) {
      const k = toKey(y, m, d);
      if (dates.includes(k)) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cal-day is-open" + (state.date === k ? " is-selected" : "");
        b.textContent = d;
        b.setAttribute("aria-pressed", String(state.date === k));
        b.setAttribute("aria-label", `saturday, ${MONTHS[m - 1]} ${d}`);
        b.addEventListener("click", () => selectDate(k));
        cal.appendChild(b);
      } else {
        const s = document.createElement("span");
        s.className = "cal-day";
        s.textContent = d;
        s.setAttribute("aria-hidden", "true");
        cal.appendChild(s);
      }
    }
  }

  calPrev.addEventListener("click", () => { if (monthIdx > 0) { monthIdx--; renderCalendar(); } });
  calNext.addEventListener("click", () => { if (monthIdx < monthsWithClasses.length - 1) { monthIdx++; renderCalendar(); } });

  function selectDate(k) {
    state.date = k;
    const open = openTimes(k);
    if (state.time && !open.some((t) => t.value === state.time)) state.time = null;
    renderCalendar();
    renderTimes();
    clearError("date");
    updateSummary();
  }

  function renderTimes() {
    timesBox.innerHTML = "";
    if (!state.date) {
      timesHint.textContent = "pick a saturday first ↑";
      return;
    }
    timesHint.textContent = shortDate(state.date) + " · " + CLASS_CONFIG.location;
    const open = openTimes(state.date);
    CLASS_CONFIG.times.forEach((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (state.time === t.value ? " is-selected" : "");
      b.textContent = t.label;
      b.setAttribute("aria-pressed", String(state.time === t.value));
      if (!open.some((o) => o.value === t.value)) {
        b.disabled = true;
        b.title = "this class has already started";
      }
      b.addEventListener("click", () => {
        state.time = t.value;
        renderTimes();
        clearError("time");
        updateSummary();
      });
      timesBox.appendChild(b);
    });
  }

  // ---------- packages ----------
  form.querySelectorAll('input[name="package"]').forEach((r) => {
    r.addEventListener("change", () => {
      state.pkg = r.value;
      clearError("package");
      updateSummary();
    });
  });

  // ---------- summary ----------
  const summary = document.getElementById("class-summary");
  const timeLabel = (v) => (CLASS_CONFIG.times.find((t) => t.value === v) || {}).label || v;

  function updateSummary() {
    if (!state.date || !state.time || !state.pkg) {
      summary.hidden = true;
      return;
    }
    const p = CLASS_CONFIG.packages[state.pkg];
    summary.hidden = false;
    summary.innerHTML = "";
    const line = document.createElement("span");
    line.textContent = `${shortDate(state.date)} · ${timeLabel(state.time)} · ${p.label}`;
    const due = document.createElement("strong");
    due.textContent = p.price ? `$${p.price} via zelle` : "nothing to pay today";
    summary.append(line, due);
  }

  // ---------- validation for the custom pickers ----------
  function showError(which, text) {
    const el = document.getElementById(`err-${which}`);
    el.textContent = text;
    el.hidden = false;
  }
  function clearError(which) {
    const el = document.getElementById(`err-${which}`);
    el.textContent = "";
    el.hidden = true;
  }

  // ---------- submit ----------
  const submitBtn = document.getElementById("class-submit");
  const formError = document.getElementById("class-form-error");
  const done = document.getElementById("class-done");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    formError.hidden = true;

    let firstBad = null;
    if (!state.date) { showError("date", "pick a saturday, princess"); firstBad = firstBad || cal; }
    if (!state.time) { showError("time", "pick a class time"); firstBad = firstBad || timesBox; }
    if (!state.pkg) { showError("package", "choose how you're paying"); firstBad = firstBad || document.getElementById("pkg-fieldset"); }
    if (firstBad) {
      firstBad.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!form.reportValidity()) return;

    const p = CLASS_CONFIG.packages[state.pkg];
    const name = form.elements["name"].value.trim();
    const memo = `${shortDate(state.date).replace("sat, ", "")} ${timeLabel(state.time).replace(":00", "")} – ${name}`;

    const payload = {
      _subject: `👑 class booking — ${shortDate(state.date)} · ${timeLabel(state.time)} — ${name}`,
      _template: "table",
      _captcha: "false",
      _honey: form.elements["_honey"].value,
      "class": `${CLASS_CONFIG.className} · ${shortDate(state.date)} · ${timeLabel(state.time)} · ${CLASS_CONFIG.location}`,
      "package": p.label,
      "amount due": p.price ? `$${p.price} (zelle — check for memo "${memo}")` : "$0 — using a 4-pack credit (check their pack!)",
      "name": name,
      "email": form.elements["email"].value.trim(),
      "phone": form.elements["phone"].value.trim() || "—",
      "anything i should know": form.elements["notes"].value.trim() || "—",
      "terms & waiver accepted": "yes"
    };

    submitBtn.disabled = true;
    submitBtn.textContent = "reserving…";
    try {
      const res = await fetch(CLASS_CONFIG.formEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || String(data.success) === "false") throw new Error(data.message || "send failed");
      showDone(p, memo);
    } catch (err) {
      formError.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = "reserve my spot ✨";
    }
  });

  // ---------- after booking: zelle instructions ----------
  function showDone(p, memo) {
    document.getElementById("done-class").textContent =
      `${shortDate(state.date)} · ${timeLabel(state.time)} · ${CLASS_CONFIG.location}`;
    const payBox = document.getElementById("done-pay");
    const freeBox = document.getElementById("done-free");
    if (p.price) {
      document.getElementById("pay-amount").textContent = `$${p.price}`;
      document.getElementById("pay-to").textContent = CLASS_CONFIG.zelle.display;
      document.getElementById("pay-memo").textContent = memo;
      document.getElementById("copy-to").dataset.copy = CLASS_CONFIG.zelle.copy;
      document.getElementById("copy-memo").dataset.copy = memo;
      document.getElementById("done-pack-note").hidden = state.pkg !== "pack";
      payBox.hidden = false;
      freeBox.hidden = true;
    } else {
      payBox.hidden = true;
      freeBox.hidden = false;
    }
    form.hidden = true;
    done.hidden = false;
    done.scrollIntoView({ behavior: "smooth", block: "start" });
    done.querySelector("h3").focus();
  }

  done.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    const text = btn.dataset.copy;
    const flash = () => {
      const old = btn.textContent;
      btn.textContent = "copied ✓";
      setTimeout(() => { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(flash, () => {});
    }
  });

  document.getElementById("book-another").addEventListener("click", () => {
    state.date = state.time = null;
    // keep name/email/phone so booking the next one is quick
    form.querySelectorAll('input[name="package"]').forEach((r) => { r.checked = false; });
    state.pkg = null;
    submitBtn.disabled = false;
    submitBtn.textContent = "reserve my spot ✨";
    renderCalendar();
    renderTimes();
    updateSummary();
    done.hidden = true;
    form.hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  renderCalendar();
  renderTimes();
})();
