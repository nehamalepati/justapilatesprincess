/* ✏️  the feedback form (justapilatesprincess.com/feedback.html)
 *
 * edit the questions here and push: the page and your results page both
 * update by themselves. question types:
 *   choice    pick one          (options; "other" adds a write-in box)
 *   checks    pick any          (options; "other" adds a write-in box)
 *   rating    1 to 5            (low / high labels)
 *   text      write-in answer
 * required: true means it must be answered. keep each id the same once
 * people have answered, or old answers won't line up with the new question.
 */
export const FEEDBACK_FORM = {
  title: "a little check-in 💜",
  intro: "i'd love to hear how your time with just a pilates princess has felt so far, what i could do better, and what you'd love to see in 2027. it's anonymous and takes about 5 minutes. thank you for being here, princess 👑",
  thanks: "thank you so much for sharing, princess. every answer helps me make this little community even better 💜",
  sections: [
    {
      title: "getting to know you",
      questions: [
        { id: "found", type: "choice", required: true, label: "how did you first find just a pilates princess?",
          options: ["instagram", "tiktok", "partiful", "blnd studio", "a friend / word of mouth", "an event with a local brand", "other"] },
        { id: "attended", type: "choice", required: true, label: "how many classes or events have you come to?",
          options: ["none yet, but i'd love to!", "1", "2-3", "4-6", "7 or more"] },
        { id: "drew", type: "checks", required: true, label: "what drew you in?", hint: "pick all that apply",
          options: ["trying pilates for the first time", "the desilates twist (desi music, dance & culture)", "gentle, beginner-friendly movement",
            "meeting new people & finding community in boston", "prenatal or postpartum support", "the chai, matcha & treats, of course!", "other"] },
        { id: "solo", type: "choice", required: true, label: "have you come to a class or event solo?",
          options: ["yes, i usually come solo", "yes, i've come both solo and with friends", "no, but i'd feel comfortable doing so",
            "no, i'm more comfortable coming with someone i know", "i haven't come to one yet"] }
      ]
    },
    {
      title: "your experience",
      questions: [
        { id: "r_welcome", type: "rating", required: true, label: "welcoming vibe", low: "poor", high: "excellent" },
        { id: "r_cues", type: "rating", required: true, label: "clear cues & instruction", low: "poor", high: "excellent" },
        { id: "r_pace", type: "rating", required: true, label: "pace & difficulty", low: "poor", high: "excellent" },
        { id: "r_variety", type: "rating", required: true, label: "class & event variety", low: "poor", high: "excellent" },
        { id: "r_value", type: "rating", required: true, label: "value for money", low: "poor", high: "excellent" }
      ]
    },
    {
      title: "what's next?",
      questions: [
        { id: "more_of", type: "checks", required: true, label: "what would you love to see more of?", hint: "pick all that apply",
          options: ["weekly mat classes", "desilates events", "prenatal & postnatal classes", "mommy & me", "stretch & recovery",
            "private 1:1 sessions", "collabs with local brands (chai, matcha, food)", "outdoor classes when it's warm", "other"] },
        { id: "times", type: "checks", required: false, label: "which times work best for you?", hint: "pick all that apply",
          options: ["weekday mornings", "weekday evenings", "saturday mornings", "saturday afternoons", "sunday mornings", "sunday afternoons"] },
        { id: "how_often", type: "choice", required: false, label: "how often would you love to come?",
          options: ["once a week", "twice a week", "a few times a month", "once a month", "no preference"] },
        { id: "barriers", type: "checks", required: true, label: "what usually keeps you from coming?", hint: "pick all that apply",
          options: ["pricing", "scheduling", "location & getting there", "classes or events selling out", "nerves about coming alone",
            "not sure it's right for my level", "nothing, i'll be there!", "other"] },
        { id: "favorite", type: "text", required: false, label: "what's been your favorite moment with us?" },
        { id: "keep", type: "text", required: false, label: "as we grow, what would you love for me to keep in mind?" },
        { id: "anything", type: "text", required: false, label: "anything else you'd like me to know?" }
      ]
    }
  ]
};

const ALL = FEEDBACK_FORM.sections.flatMap((s) => s.questions);

/** keep only real answers to real questions; returns { ok, answers } or { error } */
export function cleanFeedback(raw) {
  if (!raw || typeof raw !== "object") return { error: "bad request" };
  const out = {};
  for (const q of ALL) {
    const v = raw[q.id];
    const other = typeof raw[`${q.id}__other`] === "string" ? raw[`${q.id}__other`].trim().slice(0, 300) : "";
    if (q.type === "choice") {
      if (typeof v === "string" && q.options.includes(v)) out[q.id] = v === "other" && other ? `other: ${other}` : v;
    } else if (q.type === "checks") {
      if (Array.isArray(v)) {
        const picked = [...new Set(v.filter((x) => q.options.includes(x)))];
        if (picked.length) out[q.id] = picked.map((x) => (x === "other" && other ? `other: ${other}` : x));
      }
    } else if (q.type === "rating") {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 5) out[q.id] = n;
    } else if (q.type === "text") {
      if (typeof v === "string" && v.trim()) out[q.id] = v.trim().slice(0, 2000);
    }
    if (q.required && out[q.id] === undefined) return { error: `please answer: ${q.label}` };
  }
  return { ok: true, answers: out };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** password-protected results page: tallies, averages and every written answer */
export function resultsPage(rows) {
  const all = rows.map((r) => ({ at: r.created_at, a: JSON.parse(r.answers) }));
  const n = all.length;
  const bar = (label, count, total) => {
    const pct = total ? Math.round((count / total) * 100) : 0;
    return `<div class="row"><span class="lab">${esc(label)}</span><span class="track"><span style="width:${pct}%"></span></span><span class="num">${count} · ${pct}%</span></div>`;
  };
  const date = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }).toLowerCase();

  const blocks = FEEDBACK_FORM.sections.map((sec) => {
    const qs = sec.questions.map((q) => {
      const answered = all.filter((r) => r.a[q.id] !== undefined);
      let body = "";
      if (q.type === "rating") {
        const vals = answered.map((r) => r.a[q.id]);
        const avg = vals.length ? (vals.reduce((x, y) => x + y, 0) / vals.length).toFixed(1) : "–";
        body = `<p class="avg">${avg}<small> / 5 average</small></p>` + [5, 4, 3, 2, 1].map((k) => bar(String(k), vals.filter((v) => v === k).length, vals.length)).join("");
      } else if (q.type === "text") {
        body = answered.length
          ? `<ul class="quotes">${answered.slice().reverse().map((r) => `<li>“${esc(r.a[q.id])}”<small>${date(r.at)}</small></li>`).join("")}</ul>`
          : `<p class="empty">no answers yet</p>`;
      } else {
        const counts = new Map(q.options.filter((o) => o !== "other").map((o) => [o, 0]));
        const others = [];
        for (const r of answered) for (const v of [].concat(r.a[q.id])) {
          if (counts.has(v)) counts.set(v, counts.get(v) + 1);
          else others.push(v);
        }
        if (q.options.includes("other")) counts.set("other", others.length);
        const total = q.type === "checks" ? answered.length : answered.length;
        body = [...counts].map(([o, c]) => bar(o, c, total)).join("") +
          (others.length ? `<ul class="quotes">${others.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : "");
      }
      return `<div class="q"><h3>${esc(q.label)}</h3><p class="meta">${answered.length} of ${n} answered${q.type === "checks" ? " · people could pick more than one" : ""}</p>${body}</div>`;
    }).join("");
    return `<section><h2>${esc(sec.title)}</h2>${qs}</section>`;
  }).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>feedback · just a pilates princess</title><style>
body{font-family:Karla,Helvetica,Arial,sans-serif;background:#f2ecf9;color:#33224b;margin:0 auto;padding:1.5rem;max-width:760px}
h1{font-family:Georgia,serif;font-weight:600;margin-bottom:.3rem}h2{font-family:Georgia,serif;font-size:1.35rem;margin:0 0 1rem}
h3{font-size:1rem;margin:0}.meta{font-size:.8rem;color:#7b5ea7;margin:.15rem 0 .6rem}
nav a{color:#7b5ea7;font-weight:700;font-size:.9rem;margin-right:1rem}
section{background:#fdfcfe;border-radius:14px;padding:1.1rem 1.2rem;margin:1rem 0;box-shadow:0 6px 18px rgba(51,34,75,.08)}
.q{padding:.8rem 0;border-top:1px solid #efe7f8}.q:first-of-type{border-top:0;padding-top:0}
.row{display:grid;grid-template-columns:minmax(0,1fr) 34% 4.8rem;gap:.6rem;align-items:center;font-size:.88rem;margin:.3rem 0}
.track{height:10px;background:#efe7f8;border-radius:99px;overflow:hidden}.track span{display:block;height:100%;background:#7b5ea7;border-radius:99px}
.num{text-align:right;color:#5a4678;font-size:.8rem}.avg{font:600 1.8rem Georgia,serif;margin:0 0 .3rem}.avg small{font:400 .85rem Karla,sans-serif;color:#5a4678}
.quotes{list-style:none;padding:0;margin:.5rem 0 0;display:grid;gap:.45rem}.quotes li{background:#f2ecf9;border-radius:10px;padding:.55rem .8rem;font-size:.92rem}
.quotes small{display:block;color:#9a8ab3;font-size:.75rem;margin-top:.2rem}.empty{color:#9a8ab3;font-size:.9rem;margin:0}
.big{font:600 2.4rem Georgia,serif}@media(max-width:520px){.row{grid-template-columns:minmax(0,1fr) 28% 4.2rem}}</style></head><body>
<nav><a href="/admin">← class roster</a><a href="/admin/feedback.csv">download all answers (csv)</a></nav>
<h1>feedback 💜</h1><p><span class="big">${n}</span> ${n === 1 ? "response" : "responses"} · anonymous · share the form: <a href="https://justapilatesprincess.com/feedback.html" style="color:#7b5ea7">justapilatesprincess.com/feedback.html</a></p>
${blocks}</body></html>`;
}

/** every answer as a spreadsheet */
export function resultsCsv(rows) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["submitted", ...ALL.map((q) => q.label)];
  const lines = rows.map((r) => {
    const a = JSON.parse(r.answers);
    return [new Date(r.created_at).toISOString(), ...ALL.map((q) => [].concat(a[q.id] ?? "").join("; "))].map(cell).join(",");
  });
  return [head.map(cell).join(","), ...lines].join("\r\n");
}
