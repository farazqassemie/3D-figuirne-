# Figurine Studio (figurine-mvp): complete project handbook

> **Purpose of this file.** This is the single, complete description of the project: what it is, every file, every rule, every decision, its full history and how to rebuild it from nothing. It is written so that a person or another AI that has never seen the project can understand it in detail and continue the work.
>
> Last updated: 2026-12-14. Last code commit described: `87e7f32`. **New session? Read §0.5 "Where we left off" first.**

---

## 0. Quick facts

| Item | Value |
|---|---|
| What it is | A web app. A customer uploads phone photos of a person and gets an AI-generated 3D model (GLB file). They can download it, or pay to have it 3D-printed as a figurine (5, 10 or 15 cm). |
| Market | United States (US legal pages, US shipping only, USD prices) |
| Stack | Node.js 20, Express 4 (ES modules), multer (uploads), sharp (image processing), `@fal-ai/client`, plain HTML/CSS/JS front end (no framework, no build step), Google `<model-viewer>` for the 3D viewer |
| Database | None. JSON files on disk in `data/` (jobs, passes, payments) plus uploaded files in `data/uploads/<jobId>/` |
| AI engines | **Model 1** = Rodin Gen-2.5 via fal.ai. **Model 2** = Hi3D (hitem3d.ai): Figurine v2.1, Figurine v3.0, Portrait |
| Hosting | Railway, US East, 1 replica, persistent volume at `/app/data`, Docker build, auto-deploys on every push to `main` |
| Live URL | https://diyscan.3dheadquarter.com (custom domain, added 2026-12-12). The old address https://3d-figuirne-production.up.railway.app still works and must stay: Square's webhook uses it. |
| Admin dashboard | `https://<host>/admin.html?token=<ADMIN_TOKEN>` |
| Code | GitHub `farazqassemie/3D-figuirne-` (branch `main`). Local copy on the owner's Mac: `~/Desktop/right side desktop/3dmodel` |
| Railway project name | "invigorating-possibility" |
| Payments | **Square** (hosted checkout + signed webhooks), built 2026-11-21, tested against a fake Square locally. Goes live once the owner adds the Square keys on Railway (sandbox first, then production). Until then the live server refuses checkout instead of giving free test payments. |
| Sales data | `/sales.html?token=<ADMIN_TOKEN>`: who bought what, which size/pack, price, status, totals, conversion, CSV export |
| Status | Live on the custom domain https://diyscan.3dheadquarter.com since 2026-12-12. |

---

## 0.5 Where we left off (handoff, 2026-12-12)

**Status:** the site is LIVE with real (production) Square payments at https://diyscan.3dheadquarter.com. Emails are sent through Resend from @3dhqsd.com. The main contact email is team@3dhqsd.com. Everything is pushed to `main` (Railway auto-deploys from it).

**Starting work on any computer:** `git pull` first. Work on one computer at a time and push when done. You don't need a `.env` file; the live keys are in Railway → Variables. Never read or print secrets.

**Rules the owner set (always follow):**
- Never start a paid AI generation, a real payment or any test that costs money without the owner's explicit OK. Use the mock test kit instead (§11; run against a copy without `.env`, ports changed to 3100).
- Ask the owner before every push to `main`, because a push changes the live site.
- Explain things in plain, simple English and go step by step. The owner is not a programmer.
- Keep the owner's personal email private. Don't enter cards, passwords or API keys anywhere.

**Current business setup (decided by the owner):**
- Customer-facing name for credits: "3D processing tokens": 1 = $2.99, 2 = $4.99, 3 = $6.99, or choose your own 4–20 at $2.33 each.
- Print sizes: 3–8 inches, $129–$529. **Shipping is NOT included.** The owner sends a Square invoice for shipping after each order and ships once it's paid.
- Delivery: up to 28 business days in California; other states longer (no number set yet).
- 3D model file download: $99, free with a paid print. The viewer still loads the full file (the owner chose "just a paid button").
- **All sales final.** No returns or refunds; only the exceptions the law requires are kept in the Terms. Every checkout has a required "I agree" box, saved on the payment (`agreement`, `TERMS_VERSION`).
- Customers must enter a valid email at every checkout. It is never pre-filled on Square.
- **Customer UI (redesigned 2026-12-07, commit `3c19140`):** home page offers "Full figurine" (uses Model 2 v3.0, falling back to v2.1 then Model 1 if locked) and "Portrait bust", one start button, prices read from `/api/pricing`, trust lines. No engine/version names, no "Locked" buttons and no admin link are shown to customers. A shared header ("Figurine Studio" + "My models") is added by `legal.js` on customer pages. Upload page (`flow3.html`) is 4 steps with a step bar: 1 Get ready (owner's guide image + tick-box checklist incl. distance and HEIC help; must tick all), 2 Photos (2×2 boxes on phones under 380px; collapsible "Reminder before you upload"), 3 Permission (the 4 consent boxes, wording unchanged), 4 Create (tokens box). The phone back button moves between steps. Waiting screen: timer, honest progress list, "This can take 10–12 minutes… we'll also email you". Model-ready page: sizes as tap boxes under the viewer, one "Order N-inch figurine · $X" button, then the $99 file, then "Not happy? Make a new one (uses 1 token)". Generation times are shown only with the admin link.
- **Custom domain (2026-12-12):** the app still runs on Railway; SiteGround only holds DNS for 3dheadquarter.com (Site Tools → Domain → DNS Zone Editor): CNAME `diyscan` → `8ge33958.up.railway.app` and TXT `_railway-verify.diyscan`. Railway variables: `PUBLIC_BASE_URL`=https://diyscan.3dheadquarter.com (Square return links, email links) and `SQUARE_WEBHOOK_URL`=https://3d-figuirne-production.up.railway.app/api/webhooks/square, because the webhook registered in Square still uses the old address (its signature covers the URL). Don't remove the old Railway domain or that variable unless the webhook in Square is changed at the same time.
- **Upload page update (commit `87e7f32`, replaces the tick-every-step checklist above):** steps are bullet points with one required "Understood" tick; empty photo boxes show faded poses (`public/pose-*.webp`, cropped from the guide images), 2×2 under 480px; "Saving your photos" button is animated; Back after "Create my 3D model" shows "Your model is already being made" instead of the form (sessionStorage `figurineLastSubmit`).
- **Portraits use Hi3D v3.0 (2026-12-14):** Hi3D support confirmed by email (2026-12-13) that v3.0 is one model for both General and Portrait; the "Portrait" option on their website is only a legacy label. So portraits now send `hi3dv3.0` at `2048quality` (same 45 credits, still one front photo) instead of `scene-portraitv2.1` at 1536pro. **To go back without a code change:** set `HI3D_PORTRAIT_MODEL=scene-portraitv2.1` in Railway → Variables (the resolution follows the model automatically). The owner should compare one real portrait with an older one.
- **Backups (2026-12-15):** Railway Hobby has no volume backups (Pro only), so the owner's Mac pulls one. `GET /api/admin/backup` (admin token in the `x-admin-token` header only; `?token=` is refused) streams `data/` as a .tar.gz WITHOUT customer photos (`photos_*`, biometric data that must still disappear after `PHOTO_RETENTION_DAYS`); one backup at a time. `scripts/mac-backup/backup.sh` (installed in `~/DIY-3DHQ-Backup/`, launchd agent `com.3dhq.diy-backup`, checks at 10:15 and 20:15 and on login) downloads it at most every 2 days, checks it, then replaces the single copy `latest-backup.tar.gz`; a failed download keeps the old copy. Token comes from the macOS Keychain item `diy3dhq-backup`. Log: `~/DIY-3DHQ-Backup/backup.log`. Restore = unpack into the Railway volume `/app/data`.
- **Owner's design preference:** keep this clean style, but always keep the owner's guide images (`public/guide-*.webp`) and the distance guidance (8–10 ft figurine, 3 ft portrait). The Model 2 figurine image has "Model 1" printed in its heading; the page hides that strip with CSS (`.guide-frame.crop-top`).
- **Failed generations (commit `8436ddd`):** if the customer's photos can't be used (`failReason: 'photos'`, caught before any paid call), there is NO free retry: they start over with new photos, which uses 1 token. If it fails on our side or Hi3D's (`failReason: 'service'`), the customer gets up to 2 free retries per model (`MAX_FREE_RETRIES`, `job.freeRetries`), then is told to email team@. Every service failure emails the owner "⚠️ VERY IMPORTANT: failed generation" (`emailOwnerFailedGeneration` in `lib/notify.js`). Terms updated to match (`TERMS_VERSION` 2026-12-07.2). A retry never pays Hi3D twice for a finished run (it resumes the earlier task); Hi3D refunds its own failed tasks (per their docs; not yet seen on the account).
- Hi3D cost: 45 credits ($0.90) per Model 2 generation (Figurine v3.0 and Portrait, both `hi3dv3.0` 2048quality, with texture + PBR). Balance on 2026-12-07: 1,505 credits ≈ 33 generations.
- Caching: `/vendor/*` 1 year, images 1 day, pages/CSS/JS revalidate on every visit (so deploys show at once).
- CA sales tax on prints is OFF until `SALES_TAX_CA_PERCENT` is set on Railway.
- Admin page (`/admin.html?token=…`) has views for models made, 3D files bought and print orders (with ship-by date). Sales page (`/sales.html?token=…`) shows the money.

**Open reminders for the owner (repeat them at the end of answers):**
1. Lawyer review of the Terms (all sales final, shipping invoices, what happens if a shipping invoice is unpaid) and the Hi3D/BIPA issue in §14.
2. Pick a delivery time for states outside California.
3. Accountant: CA sales tax rate and seller's permit (CDTFA), then set `SALES_TAX_CA_PERCENT`; ask whether shipping invoices need sales tax too.
4. Check that 2-step login is on for the Squarespace account that controls the 3dhqsd.com domain (Kamyar's account).
5. Deactivate the old Square test payment link `square.link/u/mE4TT9qN` (it has team@ pre-filled).
6. Custom domain: DONE (see above). The QR code in `qr-code/` (local only) still needs to be checked/regenerated for the new address.
7. Confirm `ADMIN_TOKEN` on Railway is 24+ random characters.

8. Top up Hi3D credits before launch, and after the first real failure check Hi3D Task Records that the failed task's credits were refunded.

**Offered but not done / decided later:**
- The viewer loads the full-quality model, so a tech-savvy customer could save it without paying $99. The owner **deferred** a lower-quality preview copy because a worse-looking viewer may hurt sales. Don't build it unless asked.
- A separate, less urgent owner alert for "unusable photos" failures.
- A check that a California ZIP code must use state CA (tax).
- Sections §1–§14 below were written before the 2026-12-07 redesign; where they disagree with §0.5, §0.5 wins.
- The `qr-code/` folder (website QR code PNG/SVG) is on the original computer only, not in git.

---

## 1. What the product does (customer journey)

1. **Home page** (`/index.html`). The customer sees two cards:
   - **Model 1** ("Fast · best full-body figurine"): button "Make a figurine".
   - **Model 2** ("Highest detail · best face likeness"): three buttons: "Figurine v2.1", "Figurine v3.0", "Portrait".
   - Options can be **locked** (visible, faded, with a small "Locked" second line, not clickable). By default **Model 1 and Model 2 Figurine v2.1 are locked**, so customers can use **Model 2 Figurine v3.0** and **Model 2 Portrait** only.
   - The intro says "From $2.99". If the browser remembers a pass, a "My generations & models" link appears.
2. **Upload page** (`/flow3.html?engine=…&subject=…`):
   - A banner shows what is being made ("Model 2 · figurine v3.0") with a "change" link.
   - A **photo guide image** for the chosen option, plus written tips ("For the best likeness").
   - **Photo slots** (compact grid):
     - Model 1: 6 slots (Front, Front-left 45°, Left side, Front-right 45°, Right side, Back of head) in 3 columns; needs at least 4.
     - Model 2 Figurine (v2.1/v3.0): 4 slots (Front, Back, Left side 90° "face the right edge", Right side 90° "face the left edge") in 4 columns; needs Front plus at least one more.
     - Model 2 Portrait: 1 slot (Front photo, head and shoulders).
   - Photos can be picked or dragged onto slots; dropping several on the grid fills empty slots in order.
   - **Four required consent checkboxes** (age 18+, rights/permission for everyone shown, biometric processing including by providers possibly in China/Hong Kong, Terms + Privacy). The Create button stays disabled until photos are OK **and** all four are ticked.
   - If the customer has a pass, a bar says "You have N generations left" with a "copy my link" button.
3. **Click "Create my 3D preview"**:
   - **Has generations left** → photos upload, 1 generation is used, generation starts, the browser goes to the result page.
   - **No generations** → the **price box** opens (1 generation $2.99, 2 for $4.99, 3 for $6.99 "Try different outfits or different people"), plus an email field. On "Continue to payment" the photos are first saved on the server as an **unpaid draft**, then the customer goes to the payment page.
4. **Payment page** (`/pay.html`). Shows what is paid for and the amount. In test mode a yellow "Test mode" note and a "Pay $X (test)" button. Paying adds the generations to the pass, **automatically uses one and starts the draft's generation**, and sends the customer to the result page.
5. **Result page** (`/review.html?job=…&t=…&pass=…&pt=…`):
   - While running: spinner and stopwatch ("Building your 3D model").
   - When ready: the spinning 3D model, then:
     - **"Download 3D file (included)"** (free).
     - **"Order a 3D print"** → size choice (5 cm $50, 10 cm $80, 15 cm $120) + US shipping form → payment page → "Order placed 🎉" with the address.
     - **"Regenerate (uses 1 generation)"** → confirm; if there are no generations left, the price box opens to top up.
     - "My generations & models" link and a table of generation times.
   - Failed: error message + "Try again" (free; resumes the already-paid run).
   - Always (when nothing is running): **"Delete my photos and model"** (permanent).
6. **My generations page** (`/pass.html?pass=…&pt=…`): generations left/used, "Make a new model", "Buy more generations", copy private link, list of all the customer's models with status and open links.

There are **no accounts or passwords**. A customer's "pass" (their paid generations) is reached by a **private link** (pass id + secret token). The email is stored with the pass (for sending the link and receipts; email sending is **not built yet**). The browser also remembers the pass in `localStorage` under key `figurinePass`.

---

## 2. History: everything that was done, in order

| Date | Commit | What changed |
|---|---|---|
| 2026-07-21 | `c910115` | First version: photo → 3D bust with Rodin (fal.ai) and Hi3D, per-job secret tokens, Docker/Render deploy config. (Earlier experiments with video capture + KIRI photogrammetry were dropped; their code stays on disk unused.) |
| 2026-07-21 | `c0243b0` | Portrait asks for a single front photo (Hi3D's portrait model works best with one sharp front image). |
| 2026-11-11 | `0d0d9d0`, `de7db19` (PR #1) | Railway config (`railway.json`) and Railway as primary host. |
| 2026-11-14 | `4d4142d` | Admin: Download button for each job's .glb. |
| 2026-11-14 | `896e540`, `bac6ddb` | Model 2: added Hi3D v3.0 figurine option next to v2.1. |
| 2026-11-14 | `53ee1df` | Model 2 figurine shows only the 4 used slots; clear left/right wording. |
| 2026-11-14 | `ae559f8`, `841fd3e` | Upload page shows an example photo board per option; full-body wording; guide images added. |
| 2026-11-14 | `315e84f` | Lock Model 1 and Model 2 Figurine v2.1 (faded "Locked" buttons; server rejects them too). |
| 2026-11-14 | (deploy) | Deployed on Railway for client testing. |
| 2026-11-16 | `71c929a` | Admin page shows each job's uploaded photos as labelled thumbnails. |
| 2026-11-16 | `8154550` | US legal basics: Terms, Privacy Policy with Biometric Data Notice, required consent checkboxes, automatic deletion (retention), customer delete button. |
| 2026-11-16 | `9c4e23d` | Paid generations (packs) and print orders, in test payment mode; compact photo slots. |
| 2026-11-16 | `694d401` | 3-pack price confirmed at $6.99. |
| 2026-11-16 | `3d47215` | Compact home page (smaller cards/buttons, "Locked" as a small second line). |
| 2026-11-16 | `5866a97` | Price box opens on "Create my 3D preview" (after photos), not on the home page; photos saved as an unpaid draft and generation starts automatically after payment. |
| 2026-11-17 | `839a2c5` | New Model 1 photo guide image (Front, Left side 90°, Right side 90°, Back, a top-down camera-position diagram "same distance ≈ 2.5–3 m, use 2× zoom", and tips: same pose, camera at chest height, soft even light, plain background). |
| 2026-11-21 | `8327d35` | `PROJECT.md` added. |
| 2026-11-21 | `b33ea81` | Business details (main contact email changed 2026-11-30 to team@3dhqsd.com) built in (Print3d Productions LLC, San Diego, California); Terms updated with print-product, care, delivery, warranty, force-majeure and San Diego court clauses adapted from the 3DHQ terms; consent version 2026-11-21. |
| 2026-11-21 | (not on GitHub yet: owner said wait) | **Square payment gateway**, security hardening (CSP and other headers, rate limits, constant-time token checks), **sales dashboard**, payment wording in Terms/Privacy/checkout, consent version 2026-11-21.2, refunded-order handling. |

### Decisions the owner made (keep these)
> Some early decisions below were later changed (prices, sizes, download included, payment provider). The current ones are in §0.5.
- Engines are shown to customers only as **"Model 1" / "Model 2"**. Vendor names (Rodin, fal, Hi3D) are never shown to customers.
- Pricing: packs **1 / 2 / 3 generations = $2.99 / $4.99 / $6.99**. Prints **5 cm $50, 10 cm $80, 15 cm $120**.
- **Regenerate uses 1 generation.** A retry after a failure is free.
- **Email + private link** instead of accounts.
- **Download of the digital file is included** in the generation price.
- The price box must appear **on the upload page after photos are added**, when "Create" is clicked, not on the home page.
- Hosting on Railway (Vercel was rejected: jobs run up to an hour and data lives on disk). Custom domain only after the client approves.
- Payment provider: **to be chosen later** by the owner.

### Owner's working rules (for anyone continuing this work)
- **Never start a paid AI generation** (real Rodin/Hi3D call) without the owner's explicit go-ahead. Testing uses the free **mock** engine.
- Never read or print `.env` or any secret values; never type card numbers, passwords or API keys anywhere.
- Ask before granting app access/OAuth.
- Keep the owner's personal email private.
- Communicate in plain, simple English; the owner is not a programmer.

---

## 3. Architecture

```
Browser (static pages in /public)
   │  fetch JSON / multipart
   ▼
server.js (Express) ── lib/store.js ........ data/jobs/<id>.json
   │                 ── lib/commerce.js ..... data/passes/<id>.json, data/payments/<id>.json
   │                 ── lib/retention.js .... deletes old files (hourly)
   │                 ── lib/pipeline.js ..... normalize photos → run engine → save GLB
   │                         └ lib/providers/preview.js → fal.ai Rodin | Hi3D API | mock
   └ /files/uploads/<jobId>/<file>  (served only with the job token or admin token)
```

- **One single process.** Generations run in the background inside the server process (a promise that polls the vendor for up to 60 minutes). That is why it must be **one instance** with a **persistent disk**.
- On restart, jobs that were running are marked retryable (`sweepInterrupted`).
- Statelessness is **not** a goal; the disk is the database.

### Folder layout

```
3dmodel/
├── server.js                 Express app: all routes, upload handling, consent, credit checks
├── package.json              "type": "module"; start = node server.js
├── package-lock.json
├── Dockerfile                node:20-bookworm-slim, npm ci --omit=dev, CMD node server.js
├── railway.json              Dockerfile build, 1 replica, healthcheck /api/config, restart on failure
├── render.yaml               Alternative host (Render blueprint, 10 GB disk) – not used now
├── .env.example              All environment variable names with explanations
├── .gitignore / .dockerignore
├── .claude/launch.json       Local dev server config (npm start, port 3000)
├── README.md, DEPLOY.md      Older docs (partly out of date: they still say "no payments")
├── PROJECT.md                This file
├── assets/mock.gltf          Placeholder model used by the free mock engine
├── lib/
│   ├── store.js              Job JSON store + timing/log helpers
│   ├── pipeline.js           Photo normalization, running the engine, saving the result
│   ├── commerce.js           Prices, passes (credits), payments, checkout, fulfilment
│   ├── retention.js          Automatic deletion + customer deletion
│   ├── square.js             Square API: payment links, payment/order/refund lookups, webhook signature check
│   ├── security.js           Security headers (CSP etc.) + per-IP rate limits
│   ├── sales.js              Sales report for the sales dashboard
│   ├── frames.js             UNUSED (old video-frame extraction)
│   └── providers/
│       ├── preview.js        The AI engines (Rodin, Hi3D, mock), locks, engine list
│       └── recon.js          UNUSED (old KIRI photogrammetry)
├── public/                   Everything the browser loads (no build step)
│   ├── index.html            Home page (option cards)
│   ├── flow3.html            Upload page (guide, slots, consent, Create, price box trigger)
│   ├── review.html           Result page (viewer, download, print order, regenerate, delete)
│   ├── pay.html              Test payment page
│   ├── pass.html             "My generations" private page
│   ├── admin.html            Owner dashboard (jobs, photos, customers, print orders, timings)
│   ├── sales.html            Owner sales dashboard (orders, sizes, prices, totals, CSV)
│   ├── terms.html            Terms of Service
│   ├── privacy.html          Privacy Policy + Biometric Data Notice + retention schedule
│   ├── checkout.js           Shared price box + pass memory helpers
│   ├── legal.js              Shared legal footer + fills business details on legal pages
│   ├── style.css             All shared styles
│   ├── guide-model1.webp     Photo guide image for Model 1 (78 KB)
│   ├── guide-model2-figurine.webp  Photo guide for Model 2 figurines (80 KB)
│   └── guide-portrait.webp   Photo guide for Model 2 portrait (140 KB)
├── scripts/merge_head_body.py  Blender experiment: put a Hi3D portrait head on a body (not used by the app)
└── data/                     NOT in git. Runtime data (Railway volume /app/data)
    ├── jobs/<id>.json
    ├── passes/<id>.json
    ├── payments/<id>.json
    └── uploads/<jobId>/      photos (*_n.jpg normalized copies) and preview.glb
```

Local-only files not in git: `.env` (secret keys), `.webpb-active`, `.webpb-approved` (markers from an unrelated tooling setup; ignore), `data/` (also holds old merge-experiment renders like `hybrid_figure.glb`, `merged_figure.glb`, PNGs).

---

## 4. Data model

All ids are **12 hex characters** (`crypto.randomBytes(6)`); secret tokens are **32 hex characters** (`randomBytes(16)`). Files are written atomically (write `.tmp`, then rename).

### 4.1 Job (`data/jobs/<id>.json`)
```js
{
  id, token,                 // token = capability to view this job and its files
  flow: 3,
  status,                    // see state machine below
  createdAt,                 // ISO date
  engine: 'model1'|'model2', // customer choice (absent = default provider)
  subject: 'figurine'|'figurine-v3'|'portrait',
  multiViewBit: '1011',      // Model 2: which of front/back/left/right were sent
  providerOverrides: { preview: 'mock'|'fal-rodin'|'hi3d' },  // internal ?preview= test pin
  providers: { preview: 'hi3d' },
  consent: { version: '2026-11-16', at, consentAge: true, consentRights: true,
             consentBiometric: true, consentTerms: true, userAgent },
  passId,                    // which pass paid for it (null for owner tests)
  draftFiles: [absPaths],    // only while status = 'draft'
  files: { photos: ['/files/uploads/<id>/x_n.jpg', …], preview: '/files/uploads/<id>/preview.glb' },
  falMeshUrl, hi3dTaskId,    // remembered so a retry never pays twice
  timings: [{ stage: 'AI preview', provider, ms, ok }],
  log: [{ at, message }],
  error,
  printOrder: { size: '10 cm', sizeId: 'cm10', cents: 8000,
                shipping: { name, line1, line2, city, state, zip, phone },
                status: 'awaiting_payment'|'paid', paymentId, createdAt, paidAt },
  approvedAt,                // set when the print order is paid
  photosDeletedAt, deletedAt, deletedReason
}
```

**Job status state machine**
```
created ──(rejected upload)──────────────► failed
created ──draft upload──► draft ──paid──► uploaded
created ──paid upload───────────────────► uploaded ──► preview_running ──► preview_ready ──print paid──► done
                                                              └──────────► preview_failed ──Try again──► preview_running
preview_ready ──Regenerate (1 credit)──► preview_running
any finished state ──customer delete / retention──► deleted
restart: preview_running → preview_failed; created/uploaded → failed
unpaid draft older than 1 day → deleted
```

### 4.2 Pass (`data/passes/<id>.json`): a customer's paid generations
```js
{ id, token, email, credits, used, paid, jobs: [jobId…],
  history: [{ at, jobId?, change: -1|+N, why, paymentId? }], createdAt }
```
`remaining = credits - used`. `useCredit()` is synchronous (Node is single-threaded), so two requests can't both take the last credit.

### 4.3 Payment (`data/payments/<id>.json`)
```js
{ id, token, kind: 'pack'|'print', status: 'pending'|'paid', provider: 'test',
  cents, currency: 'USD', description,
  // pack:
  passId, packId, generations, next: { engine, subject, draftJobId },
  // print:
  jobId, sizeId,
  createdAt, paidAt, providerRef }
```

---

## 5. HTTP API (server.js)

Auth styles: **job token** `?t=` or header `x-job-token`; **pass token** `?pt=`; **payment key** `?k=`; **admin token** `?token=` or header `x-admin-token` (works as a master key for jobs and files).

| Method & path | Who | What |
|---|---|---|
| `GET /` and static files | anyone | `public/` |
| `GET /files/uploads/<jobId>/<file>` | job token or admin | Serves that job's photos/model only. Rejects other paths, `..`, missing token (403). Adds `X-Content-Type-Options: nosniff`. |
| `POST /api/flow3` | anyone | Multipart upload (`photos` up to 8 files, 60 MB each, JPEG/PNG/WebP only; extension taken from the MIME type, never the filename). Fields: `consentVersion`, 4 consent fields `=yes`, `engine`, `subject`, `multiViewBit`, and either `draft=1` or `pass`+`pt`. Order of checks: consent → engine available → not locked → minimum photos (Model 1: 4; Model 2 figurine: 2; portrait: 1) → draft branch **or** pass with credits (402 otherwise) → use 1 credit → store consent → start generation. Any rejection deletes the uploaded files. Returns `{ jobId, token }` (+ `draft: true`). Admin token skips payment ("owner test mode"). |
| `GET /api/jobs/:id` | job token/admin | The job without its token. |
| `POST /api/jobs/:id/approve` | – | Always 410 (orders are placed by paying for a print). |
| `POST /api/jobs/:id/regenerate` | job token/admin | Allowed from `preview_ready` (uses 1 credit unless admin; 402 `needCredits` if none) or `preview_failed` (free; reuses the paid mesh/task). Blocked if locked (for new runs), already print-ordered, or no usable photos. |
| `POST /api/jobs/:id/delete` | job token/admin | Deletes photos + model (not while running). |
| `POST /api/jobs/:id/print-checkout` | job token/admin | Body `{ size: 'cm5'|'cm10'|'cm15', shipping: {…} }`. Validates US address (2-letter state, 5 or 9-digit ZIP). Returns `{ payUrl }`. |
| `GET /api/pricing` | anyone | `{ currency, packs, printSizes, provider }` |
| `POST /api/checkout/pack` | anyone | Body `{ pack, email | (pass, pt), engine, subject, draftJob, draftToken }`. Creates/tops up a pass and a pending payment. Returns `{ payUrl: 'pay.html?p=ID&k=KEY' }`. |
| `GET /api/payments/:id?k=` | payment key | Amount/description; `next` URL once paid. |
| `POST /api/payments/:id/test-complete?k=` | payment key, **test mode only** | Marks paid via `fulfillPayment` (404 when `PAYMENTS_PROVIDER` ≠ `test`). |
| `GET /api/passes/:id?pt=` | pass token | Credits, used, remaining, list of jobs (with their tokens, so the owner of the link can open them). |
| `GET /api/jobs` | admin | All jobs (tokens removed) + `customerEmail`. |
| `POST /api/webhooks/square` | Square (signed) | Raw body; HMAC signature checked (`x-square-hmacsha256-signature`, base64 HMAC-SHA256 of webhook URL + body, constant-time). Handles `payment.created/updated` (re-fetches the payment from Square, fulfils only if COMPLETED, same order, same location, exact amount/currency) and `refund.created/updated` (re-fetches the refund, records it; a fully refunded print order becomes `refunded`). Non-2xx on temporary errors so Square retries. |
| `POST /api/payments/:id/confirm?k=` | payment key | Customer is back from Square: server asks Square for the order's tenders and payments and fulfils if paid. |
| `GET /api/admin/sales?from=&to=&test=1` | admin | Sales report (rows + totals); test payments excluded unless `test=1`. |
| `GET /api/admin/payments-status` | admin | Which provider, Square environment, webhook address, whether the key is set (never secrets). |
| `GET /api/hi3d/balance` | admin | Hi3D account balance (best effort). |
| `GET /api/config` | anyone | `{ preview: default provider }` (also the health check). |
| `GET /api/engines` | anyone | Engines + subjects + `locked` flags (drives the home page). |
| `GET /api/legal` | anyone | Business details from env vars, retention days, consent version. |

Error handler: multer errors → 400/413 with friendly text; errors with `.status` keep it; new jobs that fail have their upload folder wiped.

---

## 6. The AI engines (lib/providers/preview.js)

`resolvePreviewProvider(job)`: `providerOverrides.preview` (internal test pin) → customer `engine` (`model1`→`fal-rodin`, `model2`→`hi3d`) → default (`PREVIEW_PROVIDER` env, else `fal-rodin` if `FAL_KEY` set, else `mock`).

`availablePreviewEngines()`: Model 1 appears only if `FAL_KEY` is set (or `PREVIEW_PROVIDER=fal-rodin`); Model 2 only if both `HI3D_CLIENT_ID` and `HI3D_CLIENT_SECRET` are set and `HI3D_ENABLED` ≠ `0`. If neither: a "Mock" engine.

**Locks:** `LOCKED_OPTIONS` env, comma list of `engine` or `engine:subject`. Default `model1,model2:figurine`. `none` unlocks everything. Locked options are shown but the server refuses them (409) and the upload page hides the form.

### 6.1 Mock
Waits 8 s and copies `assets/mock.gltf` to `preview.gltf`. Free. Used for all testing.

### 6.2 Model 1: Rodin via fal.ai
- Uploads each photo to fal storage, then `fal.subscribe(endpoint, { input, timeout: FAL_MAX_WAIT_MS || 60 min })`.
- Default endpoint `fal-ai/hyper3d/rodin/v2.5` with: `image_urls`, `tier: 'Gen-2.5-Extreme-High'`, `geometry_file_format: 'glb'`, `material: 'PBR'`, `quality_mesh_option: '2M Triangle'`, `texture_mode: 'high'`, `hd_texture: true`, `is_micro: true`, `addons: { high_pack: true }`; creative mode off (hurts likeness).
- Env overrides: `RODIN_VERSION=v2` (old endpoint `fal-ai/hyper3d/rodin`), `RODIN_TIER`, `RODIN_MESH`, `RODIN_TEXTURE`, `RODIN_HDTEX=0`, `RODIN_MICRO=0`, `RODIN_HIGHPACK=0`, `RODIN_DELIGHT=1`, `RODIN_CREATIVE=1`, `RODIN_QUALITY`, `RODIN_HYPER`.
- Finds the first `.glb` URL anywhere in the response, saves it as `preview.glb`. Mesh URL is stored so a retry re-downloads instead of paying again.
- Cost noted earlier: about $0.40 per generation at normal tier (Extreme-High bills more).
- Photo order sent: front, front-left 45°, front-right 45°, left side, right side, back (max 5 used).

### 6.3 Model 2: Hi3D (hitem3d.ai)
- Base `https://api.hitem3d.ai`. Auth: `POST /open-api/v1/auth/token` with `Authorization: Basic base64(client_id:client_secret)` → `data.accessToken` (Bearer).
- Submit: `POST /open-api/v1/submit-task` (multipart) with **locked maximum quality**: `request_type=3` (geometry + texture), `resolution=1536pro`, `face=2000000`, `pbr=1`, `format=2` (GLB). Model:
  - Figurine v2.1: `hitem3dv2.1` (env `HI3D_FIGURINE_MODEL`, `HI3D_VERSION`)
  - Figurine v3.0: `hi3dv3.0` with resolution `2048quality` (v3.0 rejects 1536pro with error 10031003; `HI3D_V3_RESOLUTION=2048master` for the 145-credit tier; 2048quality = 45 credits, same as v2.1 1536pro)
  - Portrait: `hi3dv3.0` with `2048quality` since 2026-12-14 (env `HI3D_PORTRAIT_MODEL`; `scene-portraitv2.1` is the rollback and uses 1536pro). `HI3D_V3_RESOLUTION=2048master` applies to portraits too.
- **Multi-view** (figurines): photos sent as `multi_images` in the fixed order **front, back, left, right** with `multi_images_bit` (e.g. `1011`) marking which exist. Used only if the bit's count of 1s matches the image count. `HI3D_MULTIVIEW=0` disables it.
- **Portrait** sends a **single front image** (multi-view averaging blurs faces). `HI3D_PORTRAIT_MULTIVIEW=1` forces 4-view.
- Poll `GET /open-api/v1/query-task?task_id=` every 8 s until `state=success` (states: created, queueing, processing, success, failed), up to `HI3D_MAX_WAIT_MS` (60 min). Code `50010001` or state `failed` = real failure (fail fast). Other errors retried up to 5 times in a row.
- **Never pays twice:** task id and mesh URL are saved on the job. A retry first re-downloads the saved URL, then re-checks the saved task (resume if still running, download if succeeded) and only submits a new task if the old one truly failed.
- Balance: `GET /open-api/v1/balance` → `data.totalBalance` (admin page).
- Hi3D's docs don't say whether "left" means the subject's left or the camera's left. The app's slots follow the guide image (Left side = person faces the RIGHT edge of the photo). **Not yet verified with a swap test.**

### 6.4 Photo normalization (lib/pipeline.js)
Before any engine: each photo becomes `<name>_n.jpg`. Upright JPEGs ≤ 9.5 MB are copied byte-for-byte (zero loss). Others are rotated per EXIF and re-encoded at JPEG quality 100, 4:4:4 chroma, downscaled in 15% steps (not below 1536 px wide) only if over 9.5 MB (Hi3D multi-view limit is 10 MB/image). If a photo can't be decoded (e.g. HEIC), the job fails **before** any paid call with an explanation about iPhone "Most Compatible" format.

---

## 7. Payments and credits (lib/commerce.js)

Prices are set **only** in `lib/commerce.js`:
```js
PACKS = [ 1 token $2.99 (pack1), 2 tokens $4.99 (pack2), 3 tokens $6.99 (pack3) ];   // "token" = one generation
CUSTOM_PACK = { id: 'custom', min: 4, max: 20, centsEach: 233 };   // "Choose your own quantity", $2.33/token
PRINT_SIZES = [ 3in $129, 4in $199, 5in $269, 6in $369, 7in $429, 8in $529 ];   // ids in3..in8 (old cm5/cm10/cm15 orders keep their sizeLabel)
DOWNLOAD = { cents: 9900 };   // full 3D file; free if the model has a paid print order
```

- `paymentProvider()` = `PAYMENTS_PROVIDER` env; if unset, `square` when Square is configured, else `test`.
- `testPaymentsAllowed()`: the free test button works only when `NODE_ENV` ≠ production, or `ALLOW_TEST_PAYMENTS=1`. On the live server without Square, checkout answers 503 "Payments are being set up" (it used to give free paid generations to anyone).
- `checkoutUrl(payment, { buyerEmail })`: test → `pay.html?p&k`; square → creates a Square payment link (`lib/square.js`) for the server-side price, with `reference_id` = our payment id, tipping/coupons/loyalty off, buyer email prefilled, `redirect_url` = `PUBLIC_BASE_URL/pay.html?p=…&k=…`; stores `payment.square = { environment, linkId, orderId, url }`. Fails closed (503/502), never falls back to test mode.
- `confirmWithSquare(p)` / `handleSquareEvent(event)` → `acceptSquarePayment`: Square payment must be COMPLETED, match our Square order id, our location, and the exact amount and currency; mismatches are saved as `payment.problem` and shown in red on the sales page. Stores `square.paymentId`, `receiptUrl`, `receiptNumber`.
- Refunds are made by the owner **in the Square Dashboard**; the webhook records them (`refunds[]`, `refundedCents`, `refundStatus`). A fully refunded print order is marked `refunded` (don't produce it). Credits from refunded packs are **not** removed automatically.
- Payment records also snapshot `email`, and for prints `sizeLabel`, `shipping`, `engine`, `subject` (for the sales page and so a paid older checkout keeps its own size/address). A second paid print payment for an already-ordered model is flagged "Duplicate print payment … refund this one".
- **3D file download ($99, added 2026-12-07):** `POST /api/jobs/:id/download-checkout` (needs job token + real email) → payment kind `download`; when paid, `job.downloadPaid = { paymentId }`. `downloadUnlocked(job)` = paid download not fully refunded, OR a paid print order. The file is served only by `GET /api/jobs/:id/download?t=` (402 if locked). Owner chose "just a paid button": the viewer still loads the full GLB from `/files`, so a tech-savvy user could grab it; the fix would be a lighter preview GLB for the viewer.
- **All sales final (2026-12-07):** every checkout (pack, 3D file, print) needs `agree: true` from a required checkbox; `agreementFrom()` saves `{ termsVersion: TERMS_VERSION, noRefundPolicy, at, userAgent }` on the payment as proof. Bump `TERMS_VERSION` in lib/commerce.js when the Terms change. Exceptions kept in Terms because the law requires them: order we cancel/can't make, damaged/defective print, can't ship within 28 business days (FTC mail-order rule: offer cancel + refund).
- Print delivery promise: up to 28 business days from payment. Admin page (`admin.html?token=`) has views: models made, 3D files bought (with download count), print orders (with ship-by date).
- Customer-facing wording is "tokens" / "3D processing tokens"; internally still `credits` / `generations`.
- Upload page: the first click on any photo slot shows a one-time photo checklist popup; the same list is always shown as a "Reminder before you upload" box. Guide images use feet (8–10 ft; portrait ~3 ft).
- `startPackCheckout` creates a pass (needs a valid email) or tops up an existing one (needs pass + token), validates the draft job (must be status `draft` with matching token, else "Your photos expired"), and creates a pending payment.
- `startPrintCheckout` requires the job to be `preview_ready`/`done` with a model and not already paid; stores `printOrder` with status `awaiting_payment`.
- `fulfillPayment(id, providerRef)` (**idempotent**): marks paid; for a pack adds credits, sets `paid`, then if there is a draft: uses 1 credit, sets the job to `uploaded` and starts generation; for a print sets the job `done`, `approvedAt`, `printOrder.status = 'paid'`.
- `afterPaymentUrl`: pack with a started draft → its review page; pack with an engine chosen → upload page; otherwise → pass page; print → review page.
- **Card details are never entered on this site** (Square-hosted checkout → lightest PCI scope).

### Turning Square on (owner steps)
1. Square Developer Console (developer.squareup.com/apps) → create an app → **Sandbox** credentials: access token + a sandbox location id.
2. Railway → Variables: `SQUARE_ENVIRONMENT=sandbox`, `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID`, `PUBLIC_BASE_URL=https://3d-figuirne-production.up.railway.app`, `PAYMENTS_PROVIDER=square`.
3. Square app → Webhooks → add subscription: URL `PUBLIC_BASE_URL/api/webhooks/square` (shown on the sales page), events `payment.created`, `payment.updated`, `refund.created`, `refund.updated` → copy its **signature key** into `SQUARE_WEBHOOK_SIGNATURE_KEY`.
4. Test with Square's sandbox test cards (no real money), check `/sales.html`.
5. For real money: production access token + production location id, `SQUARE_ENVIRONMENT=production`, a production webhook subscription and its signature key.

### Sales dashboard (`public/sales.html`, `lib/sales.js`)
Admin token required. Date range (7 days / 30 days / this month / all / custom), tiles (net revenue after refunds, paid orders + average, pack revenue + checkout→paid rate, print revenue + rate, customers + repeat buyers, generations sold vs used), tables (packs, print sizes with price/sold/revenue/share, by model option, prints by US state, revenue by day), all-orders table (date, customer email, product, size/pack, option, price, refund, status, ship-to, Square receipt, model link; problems in red), CSV export (formula-injection safe). Test-mode payments are hidden unless "include test payments" is ticked. Linked from the top of `admin.html`.

Front end: `public/checkout.js` defines `openPackBox({ engine, subject, pass, pt, prepare })` (the modal), `savedPass()`, `rememberPass()`, `passLink()`. On the upload page `prepare` uploads the photos once as a draft (`draft=1`) and returns `{ draftJob, draftToken }`.

---

## 8. Legal, consent and privacy (US)

Built 2026-11-16. **This is not legal advice; a lawyer must review before a real launch.**

- **Business**: Print3d Productions LLC, 4335 Nobel Drive, #97, San Diego, CA 92122, team@3dhqsd.com, governing law California, courts in San Diego. The owner's related in-store scanning brand 3DHQ has its own paper terms ("3DHQ Terms & Conditions", revised July 3, 2026); its product, care, delivery, warranty, force-majeure and court clauses were adapted into the web Terms on 2026-11-21. Its clauses giving the company ownership of scans/likeness for advertising and a 7-day opt-out were deliberately **not** copied: they conflict with the biometric consent and deletion promises (BIPA etc.) of this online service.
- **Terms of Service** (`public/terms.html`, effective 2026-11-21): 18+; uploader confirms photos are of them or they have permission (parent/guardian for minors) incl. biometric consent; licence to process photos only to provide the service; banned content (no consent, celebrities, nudity, minors' sexual content, IP infringement, deepfakes); AI results vary; personal non-commercial use of the model; **Section 6**: generation packs (each generation incl. regenerate uses one, failed runs retry free, download included, generations don't expire, unused packs refundable within 14 days, used ones not refundable) and print orders (payment in full first; custom products not refundable once production starts; small differences; logos may be removed; resin material, fragile, fading/UV care; not a toy, choking warning; stands; delivery estimated 3–5 weeks, US only; damaged/defective within 7 days of delivery → reprint/repair or refund/credit at our choice); privacy and deletion; DMCA-style copyright notice; disclaimers; liability cap (greater of amount paid or $100); indemnity; governing law California, CISG excluded, informal resolution first, courts in San Diego, small claims allowed; changes; force majeure, waiver only in writing, severability, survival; contact.
- **Payments wording (2026-11-21)**: Terms §6 "Payment" (USD, paid in full first, processed by Square on its secure page, charged only when Square confirms, tax shown at checkout if any, refunds to the original method). Privacy names **Square (Block, Inc.)** as payment processor with a link to its privacy notice. The price box and print form say payment happens on Square's page, the used-generation refund rule, and that prints are custom and can't be cancelled once production starts.
- **Privacy Policy** (`public/privacy.html`): what's collected (photos, biometric info, model, email, shipping, purchase info, consent records, technical logs, messages); uses (no facial recognition, ads or AI training); sharing (3D providers possibly in China incl. Hong Kong, payment provider, US hosting, print/shipping partners, legal); no sale/sharing; **Section 4 Biometric Data Notice and Retention Schedule** (BIPA, Texas CUBI, Washington): consent first, no sale/profit, security, deletion schedule (photos after `PHOTO_RETENTION_DAYS`, models after `MODEL_RETENTION_DAYS`, immediately on request, never later than 3 years); other retention (consent/order records up to 7 years); no tracking cookies, honours GPC; state privacy rights list and how to request (delete button or email; 45-day response; appeals); children; security; international processing; changes; contact.
- Business name, email, address and state are **not hard-coded**: they come from env vars via `/api/legal` and are filled into `[data-legal]` spans by `public/legal.js`. Missing ones show a **yellow placeholder** like "BUSINESS NAME (set LEGAL_BUSINESS_NAME)". `legal.js` also adds the footer links (Terms · Privacy · Biometric Data Notice · Your Privacy Choices) to every page.
- **Consent**: 4 checkboxes on the upload page, required by the server; the job stores what was agreed, the version (`CONSENT_VERSION = '2026-11-21.2'`, set in **both** `server.js` and `flow3.html`; bump both when wording, Terms or Privacy change materially), time and browser.
- **Retention** (`lib/retention.js`, runs at boot and hourly): unpaid drafts deleted after 1 day; photos deleted `PHOTO_RETENTION_DAYS` (30) after `approvedAt` or `createdAt` (the model is kept); everything deleted after `MODEL_RETENTION_DAYS` (365). Running jobs are never touched. Deletion leaves a bare job record (status `deleted`, reason, date) for accounting.
- **Customer delete**: "Delete my photos and model" on the result page.

---

## 9. Security measures
- Every job has an unguessable token; files are only served with it (or the admin token). Job ids are validated as 12 hex chars; paths with `..` are rejected.
- Uploads: only JPEG/PNG/WebP by MIME type, stored extension from MIME (so no HTML/SVG can be stored), 60 MB limit, max 8 files.
- Admin endpoints need `ADMIN_TOKEN`; if it's not set they are locked (401).
- Tokens are never returned in job bodies or the admin list.
- Front-end output is escaped (`esc()`).
- Rejected uploads delete their photos immediately.
- Security headers on every response (`lib/security.js`): Content-Security-Policy (own site + gstatic for optional 3D decoders; the viewer itself is self-hosted, no framing, no foreign form posts, no plugins), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` (private links carry tokens), Permissions-Policy, COOP, HSTS on HTTPS, `Cache-Control: no-store` on `/api` and `/files`. `x-powered-by` off; `trust proxy` = 1 (Railway).
- Per-IP rate limits: uploads 20 / 10 min, checkouts 30 / 10 min, actions (confirm, regenerate, delete, test pay) 120 / 10 min, all API reads 1200 / 10 min → HTTP 429.
- Admin, job, pass and payment tokens compared in constant time.
- JSON bodies capped at 64 KB; webhook body 256 KB.
- Payments: prices only server-side; Square webhook signature verified; payments re-fetched from Square and amount/currency/order/location checked; idempotent fulfilment; `PUBLIC_BASE_URL` must be https (no Host-header trust); `SQUARE_API_BASE` override ignored in production; secrets only in env vars, never logged or returned.
- Sales tax (2026-11-30): `SALES_TAX_CA_PERCENT` on Railway (e.g. 7.75, from the accountant). Added only to PRINT orders shipped to CA, as an ADDITIVE order tax in the Square order; packs and other states untaxed; unset = no tax. Payment check expects price + tax (±1 cent for Square rounding) and stores the tax actually charged (`taxCents`). Sales dashboard shows tax collected separately (not revenue); refunds split proportionally. Print form and order email show the tax.
- Email (2026-11-30, `lib/email.js` + `lib/notify.js`): Resend HTTPS API, no package. Sends (1) private link after a pack is paid, (2) "model ready" when a generation finishes (only jobs with a paying customer), (3) print order confirmation, (4) new-order alert to `ORDERS_NOTIFY_EMAIL` (no private links). Idempotency keys, never blocks payments/generations, failures logged without addresses, customer text HTML-escaped. Off unless `RESEND_API_KEY` + `EMAIL_FROM` + `PUBLIC_BASE_URL` set; the price box wording switches automatically (`/api/pricing` → `emailEnabled`). Privacy policy names Resend. Test: `scripts/fake-email.mjs` (port 4200, `EMAIL_API_BASE=http://localhost:4200`).
- Hardening 2026-11-23: `?preview=` engine pin is owner-only (customers can't bypass locks); 20 wrong admin tokens per IP in 15 min → locked out for the window; startup warning + sales-page banner if `ADMIN_TOKEN` < 24 chars; in production 500 errors show a generic message (details only in logs); malformed `/files` paths → 400; draft token compared in constant time; admin page escapes all customer text; sales page only links `https://` receipts. Legal: Terms delivery clause: estimate 3–5 weeks, delays of up to one month longer possible, beyond that the customer is told and may cancel for a full refund (FTC mail-order rule) and states prices include standard US shipping (also on the print form).
- Not done yet: CAPTCHA, email verification, automated alerting.

---

## 10. Environment variables

Set on Railway → service → Variables (never commit `.env`). `PORT` is provided by the host.

| Variable | Purpose | Default |
|---|---|---|
| `FAL_KEY` | fal.ai key → enables Model 1 | – |
| `HI3D_CLIENT_ID`, `HI3D_CLIENT_SECRET` | Hi3D keys (platform.hi3d.ai/console/apiKey) → enables Model 2 | – |
| `ADMIN_TOKEN` | Admin dashboard password-like token | – (admin locked) |
| `LOCKED_OPTIONS` | Locked options, e.g. `model1,model2:figurine`, or `none` | `model1,model2:figurine` |
| `PAYMENTS_PROVIDER` | `square` or `test` | auto (`square` if configured) |
| `SQUARE_ENVIRONMENT` | `sandbox` or `production` | `sandbox` |
| `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID` | Square app credentials (secret) | – |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | From the Square webhook subscription (secret) | – |
| `PUBLIC_BASE_URL` | The site's https address, used for Square's return link and the webhook URL | – |
| `SQUARE_WEBHOOK_URL` | Only if the registered webhook URL differs | `PUBLIC_BASE_URL/api/webhooks/square` |
| `SQUARE_VERSION` | Square API version header | `2026-11-18` |
| `ALLOW_TEST_PAYMENTS` | `1` re-enables the free test button on the live server (don't, once real) | off |
| `LEGAL_BUSINESS_NAME`, `LEGAL_CONTACT_EMAIL`, `LEGAL_MAILING_ADDRESS`, `LEGAL_GOVERNING_STATE` | Shown on Terms/Privacy (optional overrides) | Built-in defaults in `server.js`: Print3d Productions LLC · team@3dhqsd.com · 4335 Nobel Drive, #97, San Diego, CA 92122 · California |
| `PHOTO_RETENTION_DAYS` / `MODEL_RETENTION_DAYS` | Auto-deletion | 30 / 365 |
| `PREVIEW_PROVIDER` | Force default engine: `fal-rodin` / `hi3d` / `mock` | auto |
| `HI3D_ENABLED=0` | Hide Model 2 | – |
| `HI3D_VERSION`, `HI3D_FIGURINE_MODEL`, `HI3D_V3_MODEL`, `HI3D_V3_RESOLUTION`, `HI3D_PORTRAIT_MODEL`, `HI3D_MULTIVIEW`, `HI3D_PORTRAIT_MULTIVIEW`, `HI3D_MAX_WAIT_MS` | Hi3D tuning (see §6.3) | max quality |
| `RODIN_*`, `FAL_MAX_WAIT_MS` | Rodin tuning (see §6.2) | max quality |
| `KIRI_KEY`, `RECON_PROVIDER` | Unused (old photogrammetry) | – |

Generate an admin token: `node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"`.

---

## 11. How to run, test and deploy

### Run locally
```bash
cd "~/Desktop/right side desktop/3dmodel"
npm install
cp .env.example .env    # fill in keys, or leave empty for free mock mode
npm start               # http://localhost:3000
```
With no keys, everything runs on the **mock** engine (8-second fake generation). For local testing the owner ran with `PHOTO_RETENTION_DAYS=100000 MODEL_RETENTION_DAYS=100000` so test data isn't auto-deleted. To test unlocked options locally use `LOCKED_OPTIONS=none` and `PREVIEW_PROVIDER=mock`.

### Free end-to-end test (no paid generation)
1. Open `/flow3.html?engine=model2&subject=figurine-v3` (or any option), add photos, tick 4 boxes, click Create.
2. Price box → pick a pack, enter an email, Continue → test pay page → "Pay (test)".
3. You land on the result page; the mock model appears after ~8 s; generations left = pack − 1.
4. Try Order a 3D print → size + address → test pay → "Order placed".
5. Owner test without paying: add `?token=<ADMIN_TOKEN>` to the upload page URL.
**Warning:** on the live site, any option whose engine has real keys will spend real vendor credits once a generation starts.

### Payment test kit (no real money, no AI spend)
`scripts/fake-square.mjs` is a fake Square server (port 4100) that answers like Square and sends signed webhooks. `scripts/square-test.mjs` runs 38 checks (checkout price, return-page confirmation, webhook fulfilment, $0.01 tamper rejected, forged webhook refused, print order + refund, sales totals, rate limit, security headers). Run both against a copy of the app **without `.env`** (so no AI keys) with: `PAYMENTS_PROVIDER=square SQUARE_ACCESS_TOKEN=fake-local-test-token SQUARE_LOCATION_ID=LOC1 SQUARE_WEBHOOK_SIGNATURE_KEY=testkey PUBLIC_BASE_URL=http://localhost:3000 SQUARE_API_BASE=http://localhost:4100 ADMIN_TOKEN=localadmin LOCKED_OPTIONS=none node server.js`, then `node scripts/fake-square.mjs` and `node scripts/square-test.mjs`. Last run 2026-11-21: all passed.

### Deploy (Railway)
Push to `main` → Railway rebuilds the Docker image and redeploys automatically (in-flight jobs are interrupted and become retryable). First-time setup: New Project → Deploy from GitHub repo → add Variables → attach a volume at `/app/data` → region US East → 1 replica → Generate Domain. Custom domain later via Settings → Networking → Custom Domain (CNAME at the registrar). Alternatives: `render.yaml` (Render), or `docker run -p 3000:3000 --env-file .env -v /srv/figurine-data:/app/data figurine-app`.

---

## 12. Rebuilding from zero (if the repo is lost)

1. **First try to recover the code**: GitHub `farazqassemie/3D-figuirne-`; the Railway deployment (its build source); the owner's Mac folder; any Time Machine backup. Customer data lives only on the Railway volume (`/app/data`).
2. If the code is truly gone, rebuild in this order, following sections 3–10 exactly:
   1. `package.json` (ES modules; deps: express 4, multer 1.4.5-lts, sharp 0.33, dotenv 16, @fal-ai/client 1.2) and the Dockerfile/railway.json from §11.
   2. `lib/store.js`: JSON job store (§4.1), `update`, `logEvent`, `timed(stage, provider, fn)` that records timings.
   3. `lib/providers/preview.js`: mock, Rodin (§6.2), Hi3D (§6.3) with never-pay-twice resume logic, engine list and locks.
   4. `lib/pipeline.js`: normalization (§6.4), `runPreview(jobId, photos, { reuseMesh })`, `startFlow3(jobId, paths)`.
   5. `lib/commerce.js`: prices, passes, payments, checkout, `fulfillPayment`, `afterPaymentUrl` (§7).
   6. `lib/retention.js` (§8).
   7. `server.js`: all routes in §5 with the exact check order of `/api/flow3`, the `/files` guard, error handler, `sweepInterrupted()` and `startRetentionSweeper()` at boot.
   8. Front end pages and their behaviour (§1, §7, §8): `style.css` (teal `#0f766e` accent, light grey `#f4f6f5` background, max width 640 px, system font, 10–12 px rounded cards, full-width buttons), `index.html`, `flow3.html`, `checkout.js`, `pay.html`, `review.html` (uses `<model-viewer>` 3.5.0 self-hosted at `public/vendor/model-viewer-3.5.0.min.js`, identical to the npm/unpkg build (sha256 8923739c…), Apache-2.0 licence alongside; polls the job every 3 s, gates the order button until the model has loaded), `pass.html`, `admin.html` (table: Job, Status, Engine, Subject, Customer, Print order, Generation time, Created, Photos thumbnails, Model file Download, open; refreshes every 5 s; shows Hi3D balance), `terms.html`, `privacy.html` (§8 contents), `legal.js`.
   9. Guide images: three WebP boards (Model 1: front / left side 90° / right side 90° / back of a person in a blue t-shirt and dark shorts on a grey background, a top-down camera-position diagram at 0°, 90°, 180°, −90° with "same distance ≈ 2.5–3 m, use 2× zoom", and four green-tick tips; Model 2 figurine: equivalent 4-view board; Portrait: head-and-shoulders front example). Recreate with an image generator if lost.
   10. Deploy (§11) and set env vars (§10).

---

## 13. Unused / experimental code (kept on purpose)
- `lib/providers/recon.js` (KIRI Engine photogrammetry, Ultra quality, 8K textures, resume logic) and `lib/frames.js` (ffmpeg video frames, sharpness scoring): from the first plan (video capture → real scan). Not imported anymore.
- `scripts/merge_head_body.py`: Blender headless script that takes a Hi3D **General** body GLB and a Hi3D **Portrait** head GLB, cuts the body's head at 82% height, scales the portrait bust to the body's head width × `--head-scale` (0.72), anchors it by the neck at the collar, joins and exports one GLB, and optionally renders a preview PNG. Run: `blender --background --python scripts/merge_head_body.py -- --body BODY.glb --head HEAD.glb --out MERGED.glb [--png PREVIEW.png]`. It was an experiment for better faces on full figurines; not part of the app.

---

## 14. Open items / to-do (as of 2026-11-21; see §0.5 for the current list)

**Before a real launch**
1. ~~Set the business details~~ Done 2026-11-21 (built-in defaults, see §10). Owner confirmed the legal name "Print3d Productions LLC".
2. **Lawyer review**, top issue: Model 2's provider (Hi3D / Hitem3D, Math Magic) appears to be **Hong Kong/China-based**. Under the US DOJ Data Security Program (28 CFR Part 202), sending biometric data of **1,000 or more US persons within 12 months** to a "country of concern" (China incl. Hong Kong) is restricted. Also review: BIPA (Illinois), Texas CUBI, Washington My Health Data Act, CCPA/CPRA and other state laws, vendor-side retention by the AI providers, whether to add arbitration, a registered DMCA agent, and business insurance.
3. **Delete test jobs made before the consent update** (jobs without a `consent` record).
4. **Turn on Square** (§7 owner steps): sandbox keys → test → production keys. Then the owner tells Claude to push the code to GitHub. **Shipping (decided 2026-12-07):** not included in print prices; the owner sends a separate Square invoice for shipping after each order and ships once it's paid. Delivery promise: up to 28 business days for CA, longer for other states and **set `SALES_TAX_CA_PERCENT`** with the rate from an accountant (plus a CA seller's permit) (California sales tax likely applies to physical prints shipped to CA; the Terms say tax is shown at checkout if it applies, but no tax line is added yet) and shipping costs.
5. **Email sending** (private link + receipts) with an email service; currently only stored.
6. Update `README.md` and `DEPLOY.md` (they still say payments/consent are out of scope).
7. Optional: CAPTCHA on checkout if abuse appears; email sending.

**Product/quality items**
- Verify Hi3D's left/right convention with a swap test (§6.3).
- Keep an eye on Hi3D credit balance (admin page).
- Decide when to unlock Model 1 / Figurine v2.1 (`LOCKED_OPTIONS`).
- Custom domain after the client approves.
- Print production/fulfilment process is manual: the owner sees paid print orders (size + address) on the admin page and downloads the model there.

---

## 15. Things learned (avoid repeating these mistakes)
- iPhone HEIC photos can't be decoded by sharp → reject before any paid call and tell the customer to use JPEG.
- Downscaling photos to 2048 px made results softer than the vendor's own web UI → keep full resolution.
- Hi3D reads multi-view images by position; always send the bit mask, or views get mislabelled.
- Multi-view averaging blurs faces → portraits use a single front photo.
- A CSS rule `.btn { display:block }` overrides the `hidden` attribute → global `[hidden] { display: none !important; }`.
- `<model-viewer>` inserted via innerHTML sometimes never loads → the page re-sets its `src` after it's defined.
- Never resubmit a vendor task when its status check merely failed (would pay twice); only after a confirmed failure.
- Vercel/Netlify/serverless can't host this (long jobs + disk).

- OBJ download (2026-12-15, `lib/objExport.js`): the paid / free-with-print 3D file can now be downloaded as GLB or as OBJ. `GET /api/jobs/:id/download?format=obj` returns `my-3d-model-xxxxxx-obj.zip` with `model.obj` (shape + UVs), `model.mtl` and the colour picture copied byte-for-byte from the GLB, so shape and colours are identical; only the glTF metal/roughness map is left out (OBJ has no slot for it, printers ignore it). Plain Node, no new packages: streams the OBJ through zlib into a zip on disk (~330 MB RAM and ~7 s for a 2-million-triangle Hi3D model), built on the first OBJ download and cached as `model.obj.zip` next to the model (left out of the Mac backup, rebuilt if needed). Downloads are counted per format in `job.downloadFormats`. Model page shows "Download GLB" and "Download OBJ (.zip)"; admin page has GLB · OBJ links. Draco/meshopt-compressed GLBs are refused with a friendly message (Hi3D files are not compressed). Practice kit: 71 checks, all passed.
