/* the "you're booked" thank-you email, sent from neha the moment a payment
 * goes through (stripe sends its own receipt separately).
 *
 * ✏️  EDIT HERE — the words people read:
 */
export const EMAIL = {
  fromName: "Neha · just a pilates princess",
  fromAddress: "hello@justapilatesprincess.com",
  replyTo: "justapilatesprincess@gmail.com",
  studio: "blnd studio · south end",
  address: "460 Harrison Ave, Suite C20, Boston, MA",
  mapUrl: "https://maps.google.com/?q=460+Harrison+Ave+Suite+C20+Boston+MA",
  site: "https://justapilatesprincess.com",
  logo: "https://justapilatesprincess.com/images/email-logo.jpg",
  // script lettering as pictures, so it looks the same in every inbox (gmail too)
  scriptHeader: "https://justapilatesprincess.com/images/email-script-header.png",
  scriptSignature: "https://justapilatesprincess.com/images/email-script-neha.png",
  classMinutes: 45,
  thanks: "thank you so much for booking just a weekly class. i can't wait to move with you and start the new year off right, together.",
  beforeClass: [
    "mats are provided, so just bring yourself",
    "wear something comfy you can move and stretch in",
    "bring a water bottle",
    "arrive about 5 minutes early so we can start on time",
    "brand new to pilates? perfect. every move has an easier option"
  ],
  changes: "a little note: all bookings are final and non-refundable.",
  signoff: "see you on the mat,",
  name: "neha 💜"
};

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");

/** a class's start as a real moment in time (handles daylight saving) */
function startUtc(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh + 5, mm);           // eastern standard time
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" });
  const shownHour = Number(fmt.format(new Date(guess)));
  if (shownHour !== hh) guess -= (shownHour - hh) * 3600 * 1000; // daylight saving: one hour earlier
  return new Date(guess);
}
const stamp = (dt) => dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function longDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()].slice(0, 3)}, ${MONTHS[m - 1].slice(0, 3)} ${d}`;
}

function googleCalUrl(c, title, minutes) {
  const s = startUtc(c.date, c.time), e = new Date(s.getTime() + minutes * 60000);
  const q = new URLSearchParams({
    action: "TEMPLATE", text: title, dates: `${stamp(s)}/${stamp(e)}`,
    details: `${minutes}-minute beginner-friendly mat pilates with neha. ${EMAIL.site}/classes.html`,
    location: `${EMAIL.studio}, ${EMAIL.address}`
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

function icsFile(classes, title, minutes, bookingId) {
  const line = (s) => s.replace(/([,;\\])/g, "\\$1");
  const now = stamp(new Date());
  const events = classes.map((c, i) => {
    const s = startUtc(c.date, c.time), e = new Date(s.getTime() + minutes * 60000);
    return [
      "BEGIN:VEVENT",
      `UID:${bookingId}-${i}@justapilatesprincess.com`,
      `DTSTAMP:${now}`, `DTSTART:${stamp(s)}`, `DTEND:${stamp(e)}`,
      `SUMMARY:${line(title)}`,
      `LOCATION:${line(`${EMAIL.studio}, ${EMAIL.address}`)}`,
      `DESCRIPTION:${line(`${minutes}-minute beginner-friendly mat pilates with neha.`)}`,
      "END:VEVENT"
    ].join("\r\n");
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//just a pilates princess//booking//EN", "METHOD:PUBLISH", ...events, "END:VCALENDAR"].join("\r\n");
}

/**
 * build the email for a confirmed booking
 * booking: { id, name, email, package, amount_cents, slots: [{date, time}] }
 * labels: { packageLabel, timeLabel(t) }
 */
export function buildConfirmation(booking, labels) {
  const first = (booking.name || "princess").trim().split(/\s+/)[0].toLowerCase();
  const n = booking.slots.length;
  const minutes = EMAIL.classMinutes;
  const title = "just a weekly class · mat pilates";
  const when = (c) => `${longDate(c.date)} · ${labels.timeLabel(c.time)}`;
  const subject = n > 1
    ? `you're booked for ${n} classes, ${first}! 👑`
    : `you're booked, ${first}! 👑 ${when(booking.slots[0])}`;
  const amount = `$${(booking.amount_cents / 100).toFixed(0)}`;

  const classRows = booking.slots.map((c) => `
          <tr><td style="padding:0 0 10px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2ecf9;border-radius:14px">
              <tr>
                <td style="padding:14px 18px;font:700 17px/1.35 Jost,Helvetica,Arial,sans-serif;color:#33224b">${esc(when(c))}
                  <div style="font:400 13px/1.4 Jost,Helvetica,Arial,sans-serif;color:#5a4678;padding:2px 0 10px">${minutes} minutes · mat pilates</div>
                  <a href="${esc(googleCalUrl(c, title, minutes))}" style="font:700 12px Jost,Helvetica,Arial,sans-serif;color:#7b5ea7;text-decoration:none;border:1px solid #cdb9e6;border-radius:99px;padding:7px 12px;display:inline-block;background:#fdfcfe">+ add to calendar</a></td>
              </tr>
            </table>
          </td></tr>`).join("");

  const tips = EMAIL.beforeClass.map((t) => `<li style="margin:0 0 6px">${esc(t)}</li>`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<link href="https://fonts.googleapis.com/css2?family=Allura&family=Jost:wght@400;500;600&display=swap" rel="stylesheet"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f2ecf9">
<div style="display:none;max-height:0;overflow:hidden">${esc(n > 1 ? `your ${n} classes are booked. dates, address and calendar links inside.` : `your class is booked. the address and a calendar link are inside.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2ecf9">
  <tr><td align="center" style="padding:28px 14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fdfcfe;border-radius:22px;overflow:hidden">
      <tr><td style="background:#33224b;padding:30px 28px 26px;text-align:center">
        <img src="${EMAIL.logo}" width="84" height="84" alt="just a pilates princess" style="border-radius:50%;border:2px solid #e8c98a;display:inline-block">
        <div style="padding-top:12px"><img src="${EMAIL.scriptHeader}" width="270" height="56" alt="just a weekly class" style="display:inline-block;width:270px;height:auto;color:#e8c98a;font:italic 24px Georgia,serif"></div>
      </td></tr>
      <tr><td style="padding:30px 28px 6px">
        <h1 style="margin:0 0 12px;font:400 50px/1.05 Allura,'Snell Roundhand',Georgia,serif;color:#33224b">you're booked, ${esc(first)}! 👑</h1>
        <p style="margin:0 0 22px;font:400 16px/1.6 Jost,Helvetica,Arial,sans-serif;color:#5a4678">${esc(EMAIL.thanks)}</p>
        <div style="font:700 12px/1 Jost,Helvetica,Arial,sans-serif;letter-spacing:3px;color:#c98b2d;padding-bottom:12px">YOUR ${n > 1 ? `${n} CLASSES` : "CLASS"}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${classRows}</table>
        <p style="margin:4px 0 0;font:400 13px/1.5 Jost,Helvetica,Arial,sans-serif;color:#5a4678">${esc(labels.packageLabel)} · ${amount} paid · your stripe receipt comes in a separate email. the attached calendar file adds ${n > 1 ? "every class" : "your class"} in one tap.</p>
      </td></tr>
      <tr><td style="padding:22px 28px 6px">
        <div style="font:700 12px/1 Jost,Helvetica,Arial,sans-serif;letter-spacing:3px;color:#c98b2d;padding-bottom:10px">WHERE</div>
        <p style="margin:0;font:700 16px/1.5 Jost,Helvetica,Arial,sans-serif;color:#33224b">${esc(EMAIL.studio)}</p>
        <p style="margin:0 0 6px;font:400 15px/1.5 Jost,Helvetica,Arial,sans-serif"><a href="${EMAIL.mapUrl}" style="color:#7b5ea7">${esc(EMAIL.address)}</a></p>
      </td></tr>
      <tr><td style="padding:18px 28px 6px">
        <div style="font:700 12px/1 Jost,Helvetica,Arial,sans-serif;letter-spacing:3px;color:#c98b2d;padding-bottom:10px">BEFORE CLASS</div>
        <ul style="margin:0;padding-left:20px;font:400 15px/1.5 Jost,Helvetica,Arial,sans-serif;color:#5a4678">${tips}</ul>
      </td></tr>
      <tr><td style="padding:18px 28px 0">
        <p style="margin:0;padding:14px 16px;background:#f2ecf9;border-left:3px solid #c98b2d;border-radius:10px;font:400 14px/1.55 Jost,Helvetica,Arial,sans-serif;color:#5a4678">${esc(EMAIL.changes)}</p>
      </td></tr>
      <tr><td style="padding:24px 28px 30px">
        <p style="margin:0;font:400 16px/1.5 Jost,Helvetica,Arial,sans-serif;color:#5a4678">${esc(EMAIL.signoff)}</p>
        <p style="margin:4px 0 0"><img src="${EMAIL.scriptSignature}" width="92" height="62" alt="neha" style="display:inline-block;vertical-align:middle;width:92px;height:auto;color:#33224b;font:italic 28px Georgia,serif"><span style="font-size:26px;vertical-align:middle;padding-left:4px">💜</span></p>
      </td></tr>
    </table>
    <p style="margin:18px 0 0;font:400 12px/1.6 Jost,Helvetica,Arial,sans-serif;color:#7b5ea7;text-align:center">
      just a pilates princess · <a href="${EMAIL.site}" style="color:#7b5ea7">justapilatesprincess.com</a><br>
      you're getting this because you booked a class. movement is not medical advice.</p>
  </td></tr>
</table></body></html>`;

  const text = [
    `you're booked, ${first}! 👑`, "",
    EMAIL.thanks, "",
    `your ${n > 1 ? `${n} classes` : "class"} (${minutes} minutes each):`,
    ...booking.slots.map((c) => `  • ${when(c)}`), "",
    `${labels.packageLabel} · ${amount} paid. your stripe receipt comes separately.`, "",
    `where: ${EMAIL.studio}`, EMAIL.address, EMAIL.mapUrl, "",
    "before class:", ...EMAIL.beforeClass.map((t) => `  • ${t}`), "",
    EMAIL.changes, "",
    EMAIL.signoff, EMAIL.name, "", EMAIL.site
  ].join("\n");

  return {
    subject, html, text,
    ics: icsFile(booking.slots, title, minutes, booking.id)
  };
}

/** send through resend; returns true when it went out */
export async function sendConfirmation(env, booking, labels) {
  if (!env.RESEND_API_KEY) return false; // not set up yet: skip quietly
  const mail = buildConfirmation(booking, labels);
  const res = await fetch(`${env.RESEND_API_BASE || "https://api.resend.com"}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `${EMAIL.fromName} <${EMAIL.fromAddress}>`,
      to: [booking.email],
      reply_to: EMAIL.replyTo,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: [{ filename: "just-a-weekly-class.ics", content: btoa(unescape(encodeURIComponent(mail.ics))) }]
    })
  });
  if (!res.ok) {
    console.error("resend failed", res.status, (await res.text()).slice(0, 300));
    return false;
  }
  return true;
}
