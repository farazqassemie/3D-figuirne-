import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import dns from 'dns';
import { spawn } from 'child_process';
import { objZipFor } from './lib/objExport.js';
import { createJob, getJob, listJobs, jobDir, update } from './lib/store.js';
import { startFlow3, runPreview } from './lib/pipeline.js';
import { previewProviderName, availablePreviewEngines, hi3dBalance, isLocked } from './lib/providers/preview.js';
import { retentionDays, deleteJobData, startRetentionSweeper } from './lib/retention.js';
import {
  validEmail, pricing, paymentProvider, getPass, ownsPass, remaining, useCredit, publicPass,
  startPackCheckout, startPrintCheckout, startDownloadCheckout, agreementFrom, downloadUnlocked, getPayment, publicPayment, fulfillPayment, afterPaymentUrl,
  checkoutUrl, confirmWithSquare, handleSquareEvent, testPaymentsAllowed,
} from './lib/commerce.js';
import { verifyWebhookSignature, squareConfigured, squareEnvironment, webhookUrl } from './lib/square.js';
import { securityHeaders, rateLimit } from './lib/security.js';
import { salesReport } from './lib/sales.js';
import { emailConfigured, sendEmailDetailed, layout } from './lib/email.js';

// Version of the consent wording on the upload page (flow3.html). Bump it
// whenever that wording, the Terms, or the Privacy Policy change materially, so
// each job records exactly which text the customer agreed to.
const CONSENT_VERSION = '2026-11-21.2';
const CONSENT_FIELDS = ['consentAge', 'consentRights', 'consentBiometric', 'consentTerms'];

const app = express();
app.disable('x-powered-by');
// Railway (and most hosts) put one proxy in front of the app; this makes
// req.ip the real visitor (for rate limits) and req.secure reflect HTTPS.
app.set('trust proxy', 1);
app.use(securityHeaders);

// Square webhook. Registered BEFORE express.json() because the signature is
// computed over the exact raw bytes Square sent.
app.post('/api/webhooks/square', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
  if (!verifyWebhookSignature(req.body, req.get('x-square-hmacsha256-signature'))) {
    return res.status(403).json({ error: 'Invalid signature' });
  }
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).json({ error: 'Bad JSON' }); }
  try {
    const result = await handleSquareEvent(event);
    console.log(`square webhook ${event.type} ${event.event_id}: ${result}`);
    res.json({ ok: true });
  } catch (err) {
    // Non-2xx makes Square retry later (e.g. if Square's API blipped).
    console.error(`square webhook ${event?.type} ${event?.event_id} failed: ${err.message}`);
    res.status(500).json({ error: 'Temporary problem, please retry' });
  }
});

app.use(express.json({ limit: '64kb' }));
// Caching: the 3D viewer library has its version in its name, so it's cached
// for a year; guide images for a day; pages, styles and scripts are always
// re-checked (ETag) so a deploy shows up at once.
app.use(express.static('public', {
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}vendor${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else if (/\.(webp|png|jpe?g|svg|ico)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=86400');
    else res.setHeader('Cache-Control', 'no-cache');
  },
}));

// Admin surfaces (job list, sales, vendor balance) expose every job + customer
// details, so they are gated behind a shared secret. Set ADMIN_TOKEN, then open
// /admin.html?token=YOUR_TOKEN. Compared in constant time.
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}
const ADMIN_TOKEN_STRONG = !!ADMIN_TOKEN && ADMIN_TOKEN.length >= 24;
if (ADMIN_TOKEN && !ADMIN_TOKEN_STRONG) {
  console.warn('WARNING: ADMIN_TOKEN is short. Use at least 24 random characters (it protects all customer data).');
}
// Wrong admin tokens are counted per visitor: after 20 wrong tries in 15 minutes
// that visitor can't try again until the window ends (stops guessing).
const adminFails = new Map();
function adminLockedOut(ip) {
  const f = adminFails.get(ip);
  return !!f && f.count >= 20 && Date.now() < f.reset;
}
function noteAdminFail(ip) {
  const t = Date.now();
  let f = adminFails.get(ip);
  if (!f || t > f.reset) { f = { count: 0, reset: t + 15 * 60 * 1000 }; adminFails.set(ip, f); }
  f.count += 1;
}
setInterval(() => { const t = Date.now(); for (const [k, f] of adminFails) if (t > f.reset) adminFails.delete(k); }, 15 * 60 * 1000).unref();
function isAdmin(req) {
  const given = req.get('x-admin-token') || req.query.token;
  if (!ADMIN_TOKEN || !given || typeof given !== 'string') return false;
  if (adminLockedOut(req.ip)) return false;
  if (safeEqual(given, ADMIN_TOKEN)) return true;
  noteAdminFail(req.ip);
  return false;
}
function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  return res.status(401).json({ error: 'Admin auth required — set ADMIN_TOKEN in .env and pass ?token=.' });
}

// A caller "owns" a job if it presents that job's capability token (?t=), or the
// admin token as a master key. This is what stops one customer from seeing
// another's photos/model just by knowing (or guessing) a job id.
function ownsJob(req, job) {
  if (job.token && safeEqual(req.query.t || req.get('x-job-token'), job.token)) return true;
  return isAdmin(req);
}

// Abuse limits per visitor (IP). Generous for real customers, tight enough to
// stop scripts from hammering uploads, checkouts or guessing links.
const limitUploads = rateLimit('uploads', 20, 10 * 60 * 1000);
const limitCheckout = rateLimit('checkout', 30, 10 * 60 * 1000);
const limitActions = rateLimit('actions', 120, 10 * 60 * 1000);
const limitReads = rateLimit('reads', 1200, 10 * 60 * 1000);
app.use('/api', limitReads);

// Serve ONLY a job's own uploads/mesh under /files, and ONLY to someone holding
// that job's token (or admin). Never job records, other jobs' files, dotfiles,
// path-traversal, or active content.
app.use(
  '/files',
  (req, res, next) => {
    let p;
    try { p = decodeURIComponent(req.path); } catch { return res.status(400).end(); }
    const m = p.match(/^\/uploads\/([a-f0-9]{12})\/[^/]+$/);
    if (!m || p.includes('..')) return res.status(403).end();
    const job = getJob(m[1]);
    if (!job || !ownsJob(req, job)) return res.status(403).end();
    next();
  },
  express.static('data', { setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') })
);

// Only real images, and the stored extension is derived from the detected MIME
// (NEVER the attacker-controlled filename) so a .html/.svg can't be stored and
// later served as active content. HEIC is rejected here (sharp can't decode it)
// instead of failing later on a paid generation.
const ALLOWED_IMAGE = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, jobDir(req.jobId)),
    filename: (req, file, cb) => {
      const ext = ALLOWED_IMAGE[file.mimetype] || '.jpg';
      cb(null, `${file.fieldname}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 8 }, // 20MB/photo: phone photos are 2–12MB
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGE[file.mimetype]) return cb(null, true);
    const e = new Error('Only JPEG, PNG, or WebP photos are allowed.');
    e.status = 400;
    cb(e);
  },
});

// ?preview= lets internal tests pin a preview engine per job, so engines can be
// A/B-measured on identical inputs instead of trusted on reputation.
const PREVIEW_PROVIDERS = ['mock', 'fal-rodin', 'hi3d'];

function withNewJob(flow) {
  return (req, res, next) => {
    const job = createJob(flow);
    // Owner-only: a customer must never be able to pick a locked or different
    // paid engine by adding ?preview= to the address.
    if (PREVIEW_PROVIDERS.includes(req.query.preview) && isAdmin(req)) {
      update(job.id, { providerOverrides: { preview: req.query.preview } });
    }
    req.jobId = job.id;
    next();
  };
}

// Turn the customer's engine pick (chosen on the home page, sent as multipart
// text fields) into validated job fields. Unknown/absent choices leave the job
// on the default provider. A subject only sticks for engines that offer one
// (Hi3D: figurine|portrait).
function engineChoiceFrom(body) {
  const engines = availablePreviewEngines();
  const chosen = engines.find((e) => e.id === body?.engine);
  if (!chosen || chosen.id === 'mock') return {};
  const out = { engine: chosen.id };
  if (chosen.subjects) {
    const ids = chosen.subjects.map((s) => s.id);
    out.subject = ids.includes(body?.subject) ? body.subject : chosen.subjects[0].id;
  }
  // Model 2 (Hi3D) multi-view: 4-bit mask of which of front/back/left/right
  // the customer supplied (e.g. "1011"). Must match the photo order/count.
  if (chosen.id === 'model2' && /^[01]{4}$/.test(body?.multiViewBit || '')) {
    out.multiViewBit = body.multiViewBit;
  }
  return out;
}

// Storage guard: when the data volume is nearly full, refuse NEW uploads so
// there's always room to save payments and orders (anyone can upload an unpaid
// draft, so this also stops someone filling the disk on purpose).
const MIN_FREE_BYTES = (Number(process.env.MIN_FREE_DISK_MB) || 1000) * 1024 * 1024;
function freeDiskBytes() {
  try { const st = fs.statfsSync('data'); return st.bavail * st.bsize; } catch { return Infinity; }
}
function requireDiskSpace(req, res, next) {
  const free = freeDiskBytes();
  if (free < MIN_FREE_BYTES) {
    console.error(`STORAGE LOW: ${Math.round(free / 1048576)} MB free — new uploads are paused. Increase the Railway volume size.`);
    return res.status(503).json({ error: 'We’re very busy right now. Please try again in a little while.' });
  }
  next();
}

app.post('/api/flow3', limitUploads, requireDiskSpace, withNewJob(3), upload.array('photos', 8), (req, res) => {
  // Any rejection below must not leave the customer's photos on disk.
  const reject = (status, error) => {
    fs.rmSync(jobDir(req.jobId), { recursive: true, force: true });
    update(req.jobId, { status: 'failed', error, files: {} });
    return res.status(status).json({ error });
  };
  // Written consent (age, rights to the photos, biometric processing, Terms and
  // Privacy) is required BEFORE anything is processed or sent to a provider.
  if (req.body?.consentVersion !== CONSENT_VERSION || !CONSENT_FIELDS.every((f) => req.body?.[f] === 'yes')) {
    return reject(400, 'Please check all the consent boxes before uploading.');
  }
  // A recognized engine the customer explicitly picked but that isn't available
  // must be REJECTED, never silently downgraded to a lower-quality default.
  const KNOWN_ENGINES = ['model1', 'model2'];
  if (KNOWN_ENGINES.includes(req.body?.engine) && !availablePreviewEngines().some((e) => e.id === req.body.engine)) {
    return reject(409, 'That engine is not available right now.');
  }
  const choice = engineChoiceFrom(req.body);
  // Locked options are visible but can't be started. A request with no engine
  // would run on the default provider (Model 1), so that's checked too.
  if (isLocked(choice.engine || 'model1', choice.subject)) {
    return reject(409, 'That option is locked right now. Please choose another one.');
  }
  // Portrait (Hi3D) uses a single front photo → min 1. Figurine (Hi3D) sends its
  // canonical front/back/left/right views → min 2. Model 1 uses the full spread → min 4.
  const min = choice.engine === 'model2' ? (choice.subject === 'portrait' ? 1 : 2) : 4;
  if (!req.files || req.files.length < min) {
    return reject(400, `At least ${min} photos required`);
  }
  // Every generation is paid for from the customer's pass (the owner can test
  // with the admin token). Taken LAST, after every other check has passed.
  let passId = null;
  // No paid generations yet: keep the photos as an unpaid DRAFT. The price box
  // then sends the customer to pay, and the payment starts this generation.
  if (!isAdmin(req) && req.body?.draft === '1') {
    const consent = {
      version: CONSENT_VERSION, at: new Date().toISOString(),
      ...Object.fromEntries(CONSENT_FIELDS.map((f) => [f, true])),
      userAgent: String(req.get('user-agent') || '').slice(0, 300),
    };
    update(req.jobId, { status: 'draft', consent, draftFiles: req.files.map((f) => f.path), ...choice });
    return res.json({ jobId: req.jobId, token: getJob(req.jobId).token, draft: true });
  }
  if (!isAdmin(req)) {
    const pass = getPass(req.body?.pass);
    if (!ownsPass(pass, req.body?.pt)) return reject(402, 'Please buy a 3D processing token first.');
    if (remaining(pass) < 1) return reject(402, 'You have no tokens left. Buy more to continue.');
    if (!useCredit(pass.id, req.jobId, 'generation')) return reject(402, 'You have no tokens left. Buy more to continue.');
    passId = pass.id;
  }
  // Keep a record of the written release: what was agreed to, and when.
  const consent = {
    version: CONSENT_VERSION,
    at: new Date().toISOString(),
    ...Object.fromEntries(CONSENT_FIELDS.map((f) => [f, true])),
    userAgent: String(req.get('user-agent') || '').slice(0, 300),
  };
  update(req.jobId, { status: 'uploaded', consent, passId, ...choice });
  startFlow3(req.jobId, req.files.map((f) => f.path)).catch(() => {});
  // The token is the customer's capability to view THIS job — hand it back once.
  res.json({ jobId: req.jobId, token: getJob(req.jobId).token });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  const { token, ...safe } = job; // never echo the token back in the body
  res.json({ ...safe, canDownload: downloadUnlocked(job) || isAdmin(req) });
});

// Orders are placed by paying for a print (see /print-checkout), not by a
// free "approve" click.
app.post('/api/jobs/:id/approve', (req, res) => {
  res.status(410).json({ error: 'Please choose a print size and pay to place your order.' });
});

// ---- Payments -------------------------------------------------------------
// Prices and pack sizes for the pages (single source: lib/commerce.js).
app.get('/api/pricing', (req, res) => res.json({ ...pricing(), emailEnabled: emailConfigured() }));

// A valid email must also have a domain that can receive mail (catches typos
// like "gmial.com"). Only the domain is looked up, never the address. If the
// lookup itself fails (DNS hiccup) the email is allowed rather than blocking a sale.
async function emailDomainOk(email) {
  const domain = String(email || '').trim().toLowerCase().split('@')[1];
  if (!domain) return false;
  const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), 4000))]);
  try {
    const mx = await withTimeout(dns.promises.resolveMx(domain));
    if (mx.some((r) => r.exchange && r.exchange !== '.')) return true;
    if (mx.length) return false; // "null MX": the domain says it accepts no email
  } catch (err) {
    if (!['ENOTFOUND', 'ENODATA'].includes(err.code)) return true; // can't tell → don't block
  }
  try {
    await withTimeout(dns.promises.resolve4(domain)); // no MX but a host: mail can still arrive
    return true;
  } catch (err) {
    return !['ENOTFOUND', 'ENODATA'].includes(err.code);
  }
}
async function requireRealEmail(email) {
  if (!validEmail(email) || !(await emailDomainOk(email))) {
    const e = new Error('Please check your email address — it doesn’t look like it can receive email.');
    e.status = 400;
    throw e;
  }
}

// Where the browser goes to pay: Square's hosted checkout page (or, in
// development, our test page). Prices always come from lib/commerce.js.
app.post('/api/checkout/pack', limitCheckout, async (req, res, next) => {
  try {
    const agreement = agreementFrom(req.body, req.get('user-agent'));
    await requireRealEmail(req.body?.email);
    const { payment } = startPackCheckout({
      agreement,
      packId: req.body?.pack, qty: req.body?.qty, email: req.body?.email,
      engine: req.body?.engine, subject: req.body?.subject,
      topUpPassId: req.body?.pass, topUpToken: req.body?.pt,
      draftJobId: req.body?.draftJob, draftToken: req.body?.draftToken,
    });
    res.json({ payUrl: await checkoutUrl(payment) });
  } catch (err) { next(err); }
});

app.post('/api/jobs/:id/print-checkout', limitCheckout, async (req, res, next) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const agreement = agreementFrom(req.body, req.get('user-agent'));
    await requireRealEmail(req.body?.email);
    const { payment } = startPrintCheckout(job, { sizeId: req.body?.size, shipping: req.body?.shipping, email: req.body?.email, agreement });
    res.json({ payUrl: await checkoutUrl(payment) });
  } catch (err) { next(err); }
});

// Buying the full 3D model file ($99; free for anyone who ordered a print).
app.post('/api/jobs/:id/download-checkout', limitCheckout, async (req, res, next) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const agreement = agreementFrom(req.body, req.get('user-agent'));
    await requireRealEmail(req.body?.email);
    const { payment } = startDownloadCheckout(job, { email: req.body?.email, agreement });
    res.json({ payUrl: await checkoutUrl(payment) });
  } catch (err) { next(err); }
});

// The 3D model file itself, only once it's unlocked (paid, or ordered a print).
app.get('/api/jobs/:id/download', limitActions, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  if (!downloadUnlocked(job) && !isAdmin(req)) return res.status(402).json({ error: 'The 3D file is $99. Buy it on your model page.' });
  const rel = String(job.files?.preview || '').split('?')[0];
  const m = rel.match(/^\/files\/(uploads\/[a-f0-9]{12}\/[^/]+)$/);
  if (!m || rel.includes('..')) return res.status(404).json({ error: 'File not found' });
  const ext = path.extname(m[1]) || '.glb';
  const model = path.resolve('data', m[1]);
  const base = `my-3d-model-${job.id.slice(0, 6)}`;
  // Keep a record of customer downloads (proof the file was delivered).
  const record = (format) => {
    if (isAdmin(req)) return;
    const fresh = getJob(job.id) || job;
    update(job.id, { downloads: (fresh.downloads || 0) + 1, lastDownloadedAt: new Date().toISOString(),
      downloadFormats: { ...(fresh.downloadFormats || {}), [format]: ((fresh.downloadFormats || {})[format] || 0) + 1 } });
  };
  // ?format=obj → the same model as OBJ: a .zip with model.obj, model.mtl and
  // the colour picture (made once, then kept next to the model).
  if (String(req.query.format || '').toLowerCase() === 'obj') {
    if (!fs.existsSync(model)) return res.status(404).json({ error: 'File not found' });
    objZipFor(model).then((zip) => {
      record('obj');
      res.download(zip, `${base}-obj.zip`, (err) => {
        if (err && !res.headersSent) res.status(404).json({ error: 'File not found' });
      });
    }).catch((err) => {
      console.error('OBJ export failed for job', job.id, err.message);
      if (!res.headersSent) res.status(500).json({ error: 'The OBJ version could not be made. Please download the GLB, or email us and we will send the OBJ.' });
    });
    return;
  }
  record('glb');
  res.download(model, `${base}${ext}`, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'File not found' });
  });
});

// The customer is back from Square's page: ask Square (server to server)
// whether it was paid. The webhook does the same independently.
app.post('/api/payments/:id/confirm', limitActions, async (req, res, next) => {
  const p = getPayment(req.params.id);
  if (!p || !safeEqual(req.query.k, p.token)) return res.status(404).json({ error: 'Payment not found' });
  try {
    const now = p.provider === 'square' && p.status !== 'paid' ? await confirmWithSquare(p) : p;
    res.json({ ...publicPayment(now), next: now.status === 'paid' ? afterPaymentUrl(now) : null });
  } catch (err) {
    console.error(`confirm ${p.id} failed: ${err.message}`);
    res.json({ ...publicPayment(p), next: null, checking: true });
  }
});

// The pay page reads the amount and description (needs the payment's key).
app.get('/api/payments/:id', (req, res) => {
  const p = getPayment(req.params.id);
  if (!p || !safeEqual(req.query.k, p.token)) return res.status(404).json({ error: 'Payment not found' });
  res.json({ ...publicPayment(p), next: p.status === 'paid' ? afterPaymentUrl(p) : null });
});

// TEST MODE ONLY: stands in for the provider confirming the payment. Disabled
// automatically as soon as PAYMENTS_PROVIDER is set to a real provider.
app.post('/api/payments/:id/test-complete', limitActions, (req, res, next) => {
  if (paymentProvider() !== 'test' || !testPaymentsAllowed()) return res.status(404).json({ error: 'Not found' });
  const p = getPayment(req.params.id);
  if (!p || p.provider !== 'test' || !safeEqual(req.query.k, p.token)) return res.status(404).json({ error: 'Payment not found' });
  try {
    const done = fulfillPayment(p.id, 'test');
    res.json({ ok: true, next: afterPaymentUrl(done) });
  } catch (err) { next(err); }
});

// A customer's pass: generations left and their models (private link).
app.get('/api/passes/:id', (req, res) => {
  const pass = getPass(req.params.id);
  if (!pass || !safeEqual(req.query.pt, pass.token)) return res.status(404).json({ error: 'Not found' });
  res.json(publicPass(pass));
});

const MAX_FREE_RETRIES = Number(process.env.MAX_FREE_RETRIES) || 2;
app.post('/api/jobs/:id/regenerate', limitActions, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  if (!['preview_ready', 'preview_failed'].includes(job.status)) {
    return res.status(409).json({ error: `Cannot regenerate in status ${job.status}` });
  }
  // A brand-new paid run on a locked option is blocked. Retrying a FAILED job is
  // still allowed: it resumes the already-paid task instead of paying again.
  if (job.status === 'preview_ready' && isLocked(job.engine || 'model1', job.subject)) {
    return res.status(409).json({ error: 'That option is locked right now, so it can’t be regenerated.' });
  }
  if (job.printOrder?.status === 'paid') {
    return res.status(409).json({ error: 'This model has already been ordered.' });
  }
  const sources = (job.files.photos || []).slice(0, 5).map((p) => path.join('data', p.replace('/files/', '')));
  if (!sources.length) {
    // e.g. a job that failed at photo normalization keeps no usable photos.
    return res.status(409).json({ error: 'No usable photos on this job — please start over and upload new ones.' });
  }
  // A regenerate of a finished model is a new paid run: it uses one generation.
  // Retrying a FAILED run is free (it resumes the run already paid for).
  if (job.status === 'preview_ready' && !isAdmin(req)) {
    if (!job.passId || !useCredit(job.passId, job.id, 'regenerate')) {
      return res.status(402).json({ error: 'You have no tokens left. Buy more to regenerate.', needCredits: true });
    }
  }
  // Free retries of a FAILED run are capped per job, so a stuck job can't be
  // retried forever against the paid AI provider. After that, a person helps.
  if (job.status === 'preview_failed' && job.failReason === 'photos' && !isAdmin(req)) {
    return res.status(409).json({ error: 'Your photos couldn’t be used, so there’s nothing to retry. Please start over with new photos (this uses 1 token).', newPhotos: true });
  }
  if (job.status === 'preview_failed' && !isAdmin(req)) {
    const used = Number(job.freeRetries) || 0;
    if (used >= MAX_FREE_RETRIES) {
      const contact = (process.env.LEGAL_CONTACT_EMAIL || 'team@3dhqsd.com').trim();
      return res.status(429).json({ error: `We couldn’t finish this model after ${MAX_FREE_RETRIES} tries. Please email ${contact} with your link and we’ll sort it out.` });
    }
    update(job.id, { freeRetries: used + 1 });
  }
  // A retry after a failure may reuse the already-paid mesh; a regenerate from
  // preview_ready means the customer wants a different result.
  runPreview(job.id, sources, { reuseMesh: job.status === 'preview_failed' }).catch(() => {});
  res.json({ ok: true });
});

// Customer-initiated deletion of their photos and model (privacy-law requests
// and the biometric policy's "delete any time" promise).
app.post('/api/jobs/:id/delete', limitActions, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.token && !ownsJob(req, job)) return res.status(403).json({ error: 'Forbidden' });
  if (['uploaded', 'preview_running'].includes(job.status)) {
    return res.status(409).json({ error: 'Your model is still being made. Please delete it once it has finished.' });
  }
  deleteJobData(job.id, 'customer request');
  res.json({ ok: true });
});

// Sales data for business decisions: who bought what, which size, at what
// price, plus totals. Admin only (contains customer emails and addresses).
app.get('/api/admin/sales', requireAdmin, (req, res) => {
  res.json(salesReport({ from: req.query.from, to: req.query.to, includeTest: req.query.test === '1' }));
});

// Payment setup status for the admin page (never shows any secret).
// Owner-only: send one sample email to check the email setup. Free: no
// purchase, no generation. Limited to a few per 10 minutes.
const limitTestEmail = rateLimit('test-email', 5, 10 * 60 * 1000);
app.post('/api/admin/test-email', requireAdmin, limitTestEmail, async (req, res) => {
  const to = String(req.body?.to || '').trim();
  if (!validEmail(to)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const r = await sendEmailDetailed({
    to,
    subject: 'Test email from your figurine website',
    html: layout({
      title: 'Your website can send emails ✓',
      intro: 'This is a test from the owner’s sales page. Customers will receive their private link, a “model ready” notice and order confirmations like this one.',
      rows: [['Sent at', new Date().toUTCString()]],
    }),
    text: 'Your website can send emails. This is a test from the owner’s sales page.',
  });
  if (!r.ok) return res.status(502).json({ error: r.error });
  res.json({ ok: true });
});

app.get('/api/admin/payments-status', requireAdmin, (req, res) => {
  res.json({
    provider: paymentProvider(),
    squareConfigured: squareConfigured(),
    squareEnvironment: squareEnvironment(),
    webhookUrl: webhookUrl() || null,
    webhookKeySet: !!process.env.SQUARE_WEBHOOK_SIGNATURE_KEY,
    testPaymentsAllowed: testPaymentsAllowed(),
    adminTokenStrong: ADMIN_TOKEN_STRONG,
    emailEnabled: emailConfigured(),
    diskFreeMB: Number.isFinite(freeDiskBytes()) ? Math.round(freeDiskBytes() / 1048576) : null,
    diskLow: freeDiskBytes() < MIN_FREE_BYTES * 2,
  });
});

// Owner-only backup: streams everything in data/ (orders, payments, tokens,
// consent records and the 3D models) as one .tar.gz. Customer photos are left
// out on purpose: they are biometric data and are auto-deleted after
// PHOTO_RETENTION_DAYS, so a copy elsewhere must not outlive that. The owner's
// Mac downloads this every 2 days (scripts/mac-backup/). Admin token in the
// x-admin-token header only, so it never lands in a URL or a log.
let backupRunning = false;
app.get('/api/admin/backup', (req, res) => {
  if (req.query.token || !isAdmin(req)) return res.status(401).json({ error: 'Admin auth required (x-admin-token header).' });
  if (backupRunning) return res.status(429).json({ error: 'A backup is already running. Try again in a few minutes.' });
  backupRunning = true;
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="diy-3dhq-backup-${day}.tar.gz"`);
  res.setHeader('Cache-Control', 'no-store');
  const tar = spawn('tar', ['-czf', '-', '--exclude=photos_*', '--exclude=*.tmp', '--exclude=model.obj.zip', '-C', path.resolve('data'), '.'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  tar.stderr.on('data', (d) => { err += d; });
  tar.stdout.pipe(res);
  const done = () => { backupRunning = false; };
  tar.on('close', (code) => {
    done();
    // 1 = "a file changed while it was read" (a job was updating): still usable.
    if (code > 1) { console.error(`backup failed (tar ${code}): ${err.slice(0, 300)}`); res.destroy(); }
  });
  tar.on('error', (e) => { done(); console.error(`backup failed: ${e.message}`); res.destroy(); });
  res.on('close', () => { if (tar.exitCode === null) tar.kill(); });
});

app.get('/api/jobs', requireAdmin, (req, res) => {
  // Don't expose per-job tokens in the admin list; add the customer's email.
  res.json(listJobs().map(({ token, ...j }) => ({ ...j, customerEmail: j.passId ? getPass(j.passId)?.email || null : null })));
});

app.get('/api/config', (req, res) => {
  res.json({ preview: previewProviderName() });
});

// Business details and retention periods shown on the legal pages. Set these
// as environment variables (Railway → Variables); unset ones show a visible
// placeholder so they can't be missed.
app.get('/api/legal', (req, res) => {
  const env = (k) => (process.env[k] || '').trim();
  res.json({
    // Defaults are the owner's business details; a Railway variable overrides them.
    businessName: env('LEGAL_BUSINESS_NAME') || 'Print3d Productions LLC',
    contactEmail: env('LEGAL_CONTACT_EMAIL') || 'team@3dhqsd.com',
    mailingAddress: env('LEGAL_MAILING_ADDRESS') || '4335 Nobel Drive, #97, San Diego, CA 92122',
    governingState: env('LEGAL_GOVERNING_STATE') || 'California',
    retention: retentionDays(),
    consentVersion: CONSENT_VERSION,
  });
});

// The engines a customer may pick right now (drives the home-page boxes).
app.get('/api/engines', (req, res) => {
  res.json({ engines: availablePreviewEngines(), default: previewProviderName() });
});

// Best-effort Hi3D account balance for the admin dashboard. Never fails the
// request — a missing key or provider error just returns { error }.
app.get('/api/hi3d/balance', requireAdmin, async (req, res) => {
  try {
    res.json({ balance: await hi3dBalance() });
  } catch (err) {
    res.json({ error: err.message });
  }
});

app.use((err, req, res, next) => {
  let status = 500;
  let message = `Server error: ${err.message}`;
  if (err instanceof multer.MulterError) {
    // Every MulterError is a bad client upload — 4xx, not 500.
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'A photo is too large (max 20MB each). Normal phone photos are 2–12MB.'
        : err.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'Too many photos — send at most 8.'
          : `Upload rejected: ${err.message}`;
  } else if (err.status) {
    status = err.status; // e.g. the fileFilter's 400 for non-image uploads
    message = err.message;
  }
  if (status >= 500) {
    // Log the real cause for the owner; customers get a plain message so no
    // internal details (file paths, provider errors) leak out.
    console.error(`${req.method} ${req.path} failed: ${err.stack || err.message}`);
    // Messages we wrote on purpose (err.status set, e.g. "Payments are being
    // set up") are safe to show; only unexpected crashes are hidden.
    if (process.env.NODE_ENV === 'production' && !err.status) message = 'Something went wrong on our side. Please try again in a moment.';
  }
  if (req.jobId) {
    const job = getJob(req.jobId);
    // Only brand-new jobs become 'failed'. A job that already has paid work
    // (a preview, a placed order) keeps its status — the upload just failed.
    if (job && ['created', 'uploaded'].includes(job.status)) {
      // A rejected upload must not leave the customer's photos behind.
      fs.rmSync(jobDir(req.jobId), { recursive: true, force: true });
      update(req.jobId, { status: 'failed', error: message, files: {} });
    } else if (job) {
      update(req.jobId, { error: message });
    }
  }
  res.status(status).json({ error: message });
});

// At boot nothing can be in flight — anything mid-run was killed by the
// restart. Move those jobs to retryable states.
function sweepInterrupted() {
  for (const job of listJobs()) {
    if (job.status === 'preview_running') {
      update(job.id, { status: 'preview_failed', error: 'Interrupted by a server restart — try again.' });
    } else if (['created', 'uploaded'].includes(job.status)) {
      update(job.id, { status: 'failed', error: 'Interrupted by a server restart — please start over.' });
    }
  }
}
sweepInterrupted();
startRetentionSweeper();

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Figurine MVP running at http://localhost:${port}`);
  console.log(`Preview engine (default): ${previewProviderName()}`);
});
