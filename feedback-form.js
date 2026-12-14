/* just a pilates princess — feedback form (feedback.html)
 * the questions come from the booking server (worker/src/feedback.js), so
 * edit them there. answers are saved anonymously; see them at
 * https://justapilatesprincess-booking.justapilatesprincess.workers.dev/admin/feedback
 */
const FEEDBACK_API = "https://justapilatesprincess-booking.justapilatesprincess.workers.dev";

(function () {
  const form = document.getElementById("fb-form");
  if (!form) return;
  const $ = (id) => document.getElementById(id);
  const box = $("fb-sections"), errBox = $("fb-error"), submitBtn = $("fb-submit");
  const PREVIEW = window.FEEDBACK_FORM_PREVIEW || null;   // set only on the design preview
  let FORM = null;

  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else n.setAttribute(k, v);
    }
    [].concat(kids).forEach((c) => c && n.appendChild(c));
    return n;
  };

  function question(q, n) {
    const wrap = el("div", { class: `fb-q fb-${q.type}`, id: `q-${q.id}`, "data-id": q.id, "data-type": q.type });
    const labelId = `lbl-${q.id}`;
    const title = el("p", { class: "fb-label", id: labelId }, [document.createTextNode(q.label)]);
    if (q.required) title.appendChild(el("span", { class: "fb-req", "aria-label": "required", text: " *" }));
    if (q.type !== "rating") wrap.appendChild(title);
    if (q.hint) wrap.appendChild(el("p", { class: "fb-hint", text: q.hint }));

    if (q.type === "choice" || q.type === "checks") {
      const group = el("div", { class: "fb-opts", role: q.type === "choice" ? "radiogroup" : "group", "aria-labelledby": labelId });
      q.options.forEach((o, i) => {
        const input = el("input", { type: q.type === "choice" ? "radio" : "checkbox", name: q.id, value: o, id: `${q.id}-${i}` });
        group.appendChild(el("label", { class: "fb-opt", for: `${q.id}-${i}` }, [input, el("span", { text: o })]));
      });
      wrap.appendChild(group);
      if (q.options.includes("other")) {
        const other = el("input", { type: "text", class: "fb-other", name: `${q.id}__other`, placeholder: "tell me more…", "aria-label": `${q.label}: other`, maxlength: "300" });
        other.hidden = true;
        wrap.appendChild(other);
        group.addEventListener("change", () => {
          const on = !!group.querySelector('input[value="other"]:checked');
          other.hidden = !on;
          if (on) other.focus();
        });
      }
    } else if (q.type === "rating") {
      const row = el("div", { class: "fb-rate-row" });
      row.appendChild(title);
      const scale = el("div", { class: "fb-scale", role: "radiogroup", "aria-labelledby": labelId });
      for (let k = 1; k <= 5; k++) {
        const input = el("input", { type: "radio", name: q.id, value: String(k), id: `${q.id}-${k}` });
        scale.appendChild(el("label", { class: "fb-dot", for: `${q.id}-${k}`, title: k === 1 ? q.low : k === 5 ? q.high : String(k) }, [input, el("span", { text: String(k) })]));
      }
      row.appendChild(scale);
      wrap.appendChild(row);
    } else {
      wrap.appendChild(el("textarea", { name: q.id, rows: "3", "aria-labelledby": labelId, maxlength: "2000", placeholder: "optional" }));
    }
    wrap.appendChild(el("p", { class: "pick-error", hidden: "" }));
    return wrap;
  }

  function render() {
    $("fb-title").textContent = FORM.title;
    $("fb-intro").textContent = FORM.intro;
    $("fb-thanks").textContent = FORM.thanks;
    box.innerHTML = "";
    FORM.sections.forEach((sec, i) => {
      const fs = el("fieldset", { class: "fb-section" }, [el("legend", { class: "fb-sec-title", text: `${i + 1} · ${sec.title}` })]);
      if (sec.intro) fs.appendChild(el("p", { class: "fb-hint fb-sec-intro", text: sec.intro }));
      const ratings = sec.questions.every((q) => q.type === "rating");
      if (ratings) {
        const legend = el("div", { class: "fb-scale-key", "aria-hidden": "true" }, [el("span", { text: `1 = ${sec.questions[0].low}` }), el("span", { text: `5 = ${sec.questions[0].high}` })]);
        fs.appendChild(legend);
      }
      sec.questions.forEach((q, j) => fs.appendChild(question(q, j)));
      box.appendChild(fs);
    });
  }

  function collect() {
    const answers = {};
    let firstMissing = null;
    form.querySelectorAll(".fb-q").forEach((w) => {
      const id = w.dataset.id, type = w.dataset.type;
      const q = FORM.sections.flatMap((s) => s.questions).find((x) => x.id === id);
      const err = w.querySelector(".pick-error");
      err.hidden = true;
      let v;
      if (type === "checks") v = [...w.querySelectorAll("input[type=checkbox]:checked")].map((i) => i.value);
      else if (type === "text") v = w.querySelector("textarea").value.trim();
      else { const c = w.querySelector("input:checked"); v = c ? c.value : ""; }
      const empty = Array.isArray(v) ? !v.length : !v;
      if (!empty) answers[id] = type === "rating" ? Number(v) : v;
      const other = w.querySelector(".fb-other");
      if (other && !other.hidden && other.value.trim()) answers[`${id}__other`] = other.value.trim();
      if (q.required && empty) {
        err.textContent = q.type === "checks" ? "pick at least one" : "pick one";
        err.hidden = false;
        firstMissing = firstMissing || w;
      }
    });
    return { answers, firstMissing };
  }

  form.addEventListener("change", (e) => {
    const w = e.target.closest(".fb-q");
    if (w) w.querySelector(".pick-error").hidden = true;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!FORM) return;
    errBox.hidden = true;
    const { answers, firstMissing } = collect();
    if (firstMissing) {
      firstMissing.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "sending…";
    try {
      if (!PREVIEW) {
        const res = await fetch(FEEDBACK_API + "/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers, _honey: form.elements["_honey"].value })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "that didn't go through");
      }
      form.hidden = true;
      $("fb-done").hidden = false;
      $("fb-done").scrollIntoView({ behavior: "smooth", block: "start" });
      $("fb-done").querySelector("h3").focus();
    } catch (err) {
      errBox.textContent = `${err.message}. please try again in a minute 💜`;
      errBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = "send my feedback 💜";
    }
  });

  (async function load() {
    try {
      FORM = PREVIEW || await fetch(FEEDBACK_API + "/api/feedback/form").then((r) => { if (!r.ok) throw 0; return r.json(); });
      render();
    } catch {
      box.innerHTML = "";
      box.appendChild(el("p", { class: "fb-loading", text: "the form couldn't load. refresh to try again, or email justapilatesprincess@gmail.com 💜" }));
      submitBtn.disabled = true;
    }
  })();
})();
