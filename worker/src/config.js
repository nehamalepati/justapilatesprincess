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
 *   packages     prices in cents (3000 = $30)
 *   holdMinutes  how long an unpaid checkout holds a spot (stripe minimum is 30)
 */
export const CONFIG = {
  firstClass: "2027-01-02",
  lastClass: "2027-01-30",
  weeksAhead: 10,
  times: [
    { value: "10:00", label: "10:00 am" },
    { value: "11:00", label: "11:00 am" }
  ],
  capacity: 6,
  skipDates: [
    // "2027-02-13",
  ],
  location: "blnd studio · 460 harrison ave, suite c20, boston (south end)",
  className: "45-minute mat pilates",
  packages: {
    single: { label: "single class", classes: 1, priceCents: 3000 },
    pack: { label: "4-class pack", classes: 4, priceCents: 10000 }
  },
  holdMinutes: 30
};
