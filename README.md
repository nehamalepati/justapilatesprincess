# just a pilates princess 👑

> **weekly classes are paused (dec 27, 2026).** classes.html shows a short "on pause" note, the nav/homepage/events links to it are gone, and `paused: true` in worker/src/config.js makes the booking server refuse new bookings and waitlist sign-ups (the roster at /admin still works). to bring them back: set `paused: false`, restore the booking page with `git checkout origin/saved-weekly-classes -- classes.html index.html events.html contact.html feedback.html` (plus the nav on other pages), and update the dates in config.js.


The website for [justapilatesprincess.com](https://justapilatesprincess.com) — desilates flows, restorative movement for beginners, and stretch & recovery, with a focus on women's health.

## What's here

| File | What it is |
| --- | --- |
| `index.html` | Homepage — hero, the three pillars, and your credentials + rotating testimonials |
| `flows.html` | The flows — all five signature classes on the "morning → moonlight" day arc |
| `library.html` | Searchable exercise library (search + category filters + detail pop-ups) — **currently hidden behind a "coming soon" popup** (see below) |
| `classes.html` | **Book a class** — the weekly saturday class: calendar, stripe checkout, "you're booked" |
| `contact.html` | **Contact** — private sessions, events & collab requests; the form sends to `justapilatesprincess@gmail.com` |
| `classes.js` | Weekly class booking page logic (calendar, checkout, "you're booked") |
| `worker/` | **Booking server** — schedule & prices in `worker/src/config.js` |
| `merch.html` | Merch shop — **currently hidden behind a "coming soon" popup** (see below) |
| `card.html` | Your digital business card — link it from a QR code at events |
| `mailing.html` | Mailing list signup — signups arrive in `justapilatesprincess@gmail.com` with the subject "💌 new mailing list signup" |
| `CNAME` | Tells GitHub Pages the site lives at `justapilatesprincess.com` — don't delete |
| `exercises.js` | **The exercise data — this is the file you'll edit most.** Every exercise's steps, cues, and video live here |
| `styles.css` | All styling (colors and fonts are defined at the top in `:root`) |
| `main.js` | Nav, scroll animations, and the library search logic |
| `images/` | Put `logo.jpg` here (your circular logo) |

## Before you launch — 1 small thing

1. **Make the copy yours.** I wrote all the class descriptions and exercise instructions in your voice as a starting point — read through `index.html` and especially `exercises.js` and tweak anything that doesn't sound like you.

(The contact form runs on [FormSubmit](https://formsubmit.co) and is already activated — submissions land in `justapilatesprincess@gmail.com`.)

## Re-opening the exercise library & merch

The library and merch tabs are still in the nav, but clicking them (or any link into them) shows a "coming soon" popup — all the content in `library.html`, `merch.html`, and `exercises.js` is saved and untouched. When you're ready to open a tab, just delete its `data-coming-soon="…"` attributes from the HTML files (search the project for `data-coming-soon`) and the original links work again.

## Mailing list

`mailing.html` runs on the same FormSubmit setup as the booking form — every signup lands in your inbox with the subject "💌 new mailing list signup", so your "list" is those emails. When someone signs up, they're redirected back to the page with a thank-you note. To actually send a newsletter later, you can collect those addresses into any email tool (or just BCC them).

## Dark mode

The site follows each visitor's system light/dark preference automatically, and the moon/sun button in the nav lets them override it (the choice is remembered per browser). If you tweak colors, the light palette lives in `:root` at the top of `styles.css` and the dark palette right below it in `:root[data-theme="dark"]`.

## Weekly saturday class (booking + payment)

`classes.html` ("book a class" in the menu) is a full booking system — **nothing to track by hand**:

1. Visitors choose **single class ($30)** or **4-class pack ($100)**, then pick their class (or all 4 pack classes) on the calendar. Each time shows spots left; full classes can't be picked.
2. **Continue to payment** holds their spot(s) and opens a secure Stripe checkout. No payment = no booking; abandoned checkouts free their spots after ~30 minutes.
3. After paying they land back on the site with a "you're booked" screen, and Stripe emails them a receipt listing their class dates.
4. **Your roster**: https://justapilatesprincess-booking.justapilatesprincess.workers.dev/admin (password = the `ADMIN_PASSWORD` repo secret). It lists who's coming to every upcoming class. Refunds happen in your Stripe dashboard; the roster's "remove" button frees their spot.

**Paying by card or bank:** the website shows $30 / $100. In the booking form's payment step, people choose **bank account ($30 / $100)** or **card ($32 / $104, covering card processing)**. In Massachusetts a card *surcharge* isn't allowed, so the card price is the regular price and paying by bank is the discount. Both go through Stripe. Bank payments take a few business days to clear: the spot is confirmed right away, the roster shows "bank payment clearing", and flags it if it hasn't cleared after 7 days (`bankClearDays`). Prices: `bankCents` / `cardCents` in `worker/src/config.js`. Bank payments need **ACH Direct Debit** turned on in Stripe (Settings → Payment methods).

**Waitlist:** when a class is full, its time button says "full · join waitlist." People leave their name and email, get a "you're on the waitlist" email, and see their place in line. When a spot frees up (someone is removed or moved on the roster, or an unpaid checkout expires), the next person gets a "a spot just opened up" email with a claim link, and the spot is held just for them for 12 hours (never later than 45 minutes before class). If they don't book in time, it goes to the next person. Free spots are saved for the waitlist, so nobody can skip the line. Each class's waitlist shows on the roster, with a remove button. Settings: `waitlist` in `worker/src/config.js`.

**How it's built:** a small Cloudflare Worker in `worker/` (free plan) keeps the bookings and talks to Stripe. It redeploys automatically through `.github/workflows/deploy-booking.yml` whenever `worker/` changes. `classes.js` holds its address in `BOOKING_API` (empty = preview mode with pretend classes).

**Editing the schedule** — `worker/src/config.js`:

- **Open more weeks**: move `lastClass` later (it's `"2027-01-30"` now, so only january is bookable).
- **Skip a saturday** (holiday, travel): add it to `skipDates`, e.g. `"2027-02-13"`. (jan 30 is skipped.)
- **Class size**: `capacity` (currently 6).
- **Times, prices, weeks shown ahead**: `times`, `packages`, `weeksAhead` (also update the price cards in `classes.html` if prices change).

Commit the change and the booking server updates in about a minute.

**Repo secrets it needs** (Settings → Secrets and variables → Actions): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STRIPE_SECRET_KEY`, `ADMIN_PASSWORD`. To switch from Stripe test mode to real payments, replace `STRIPE_SECRET_KEY` with your live key and re-run the "deploy booking server" action.

## Discount codes

The contact form has a discount-code field. The codes live at the top of `main.js` in `DISCOUNT_CODES` — add or retire codes by editing that list. Heads up: since this is a static site, codes are visible to anyone who reads the page source, and they don't process payment — the code just arrives with the booking email so **you** apply the discount when you invoice. Treat them as marketing, not security.

## Editing testimonials

The rotating quotes on the homepage live in `main.js` in the `TESTIMONIALS` array (currently the seven reviews from your personal site). Add new ones as quoted strings.

## Adding an exercise

Open `exercises.js`, copy any block between `{ ... },`, and edit it. The comment at the top of the file explains each field. To add a video, upload it to YouTube and paste the video ID (the part after `watch?v=`) into `videoId`.

## Deploying to justapilatesprincess.com

Easiest path — **GitHub Pages** (free):

1. On [github.com/new](https://github.com/new), create a **public** repo named `justapilatesprincess` (no README/gitignore — the repo already exists locally).
2. In this folder, run:

   ```sh
   git remote add origin git@github.com:nehamalepati/justapilatesprincess.git
   git push -u origin main
   ```

3. In the repo on GitHub: **Settings → Pages → Source: Deploy from a branch → main / root**. The `CNAME` file in this repo fills in the custom domain automatically — once DNS is set up, check **Enforce HTTPS**.
4. At your domain registrar (wherever you bought the domain), add DNS records:
   - Four `A` records for `@` → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - One `CNAME` record for `www` → `nehamalepati.github.io`
5. Wait for DNS (minutes to a few hours) and you're live. ✨

Netlify or Vercel also work great — drag the folder into their dashboard and point the domain at it.
