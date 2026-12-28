/* ✏️  weekly class settings — edit here, push to github, and the booking
 * server redeploys itself in about a minute.
 *
 *   firstClass   the first saturday (yyyy-mm-dd)
 *   lastClass    the last saturday open for booking (yyyy-mm-dd) — move it
 *                later when you're ready to open more weeks
 *   weeksAhead   how many saturdays are bookable at once
 *   times        class times ("hh:mm" 24h, eastern) + how they're shown
 *   capacity     spots per class
 *   skipDates    saturdays with no class — add "yyyy-mm-dd"
 *   packages     prices in cents (3000 = $30): bankCents when paying from a
 *                bank account, cardCents when paying by card (covers card fees)
 *   holdMinutes  how long an unpaid checkout holds a spot (stripe minimum is 30)
 *   waitlist     when a full class gets a free spot, the next person on its
 *                waitlist is emailed a link and the spot is held for them for
 *                offerHours (never past offerCutoffMinutes before class).
 *                if they don't book in time, it goes to the next person.
 */
export const CONFIG = {
  // true = weekly classes on pause: no new bookings or waitlist sign-ups.
  // set back to false (and restore classes.html) to reopen.
  paused: true,
  firstClass: "2027-01-02",
  lastClass: "2027-01-30",
  weeksAhead: 10,
  times: [
    { value: "10:00", label: "10:00 am" },
    { value: "11:00", label: "11:00 am" }
  ],
  capacity: 6,
  skipDates: [
    "2027-01-30",   // no class this week
  ],
  location: "blnd studio · 460 harrison ave, suite c20, boston (south end)",
  className: "45-minute mat pilates",
  packages: {
    single: { label: "single class", classes: 1, bankCents: 3000, cardCents: 3200 },
    pack: { label: "4-class pack", classes: 4, bankCents: 10000, cardCents: 10400 }
  },
  holdMinutes: 30,
  bankClearDays: 7,   // flag a bank payment on the roster if it hasn't cleared after this many days
  waitlist: { offerHours: 12, offerCutoffMinutes: 45 }
};
