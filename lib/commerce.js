import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getJob, update } from './store.js';
import { startFlow3 } from './pipeline.js';
import { emailPackPaid, emailPrintPaid, emailDownloadPaid } from './notify.js';
import {
  squareConfigured, squareEnvironment, publicBaseUrl, createPaymentLink,
  retrievePayment, retrieveOrder, retrieveRefund,
} from './square.js';

// ---------------------------------------------------------------------------
// Prices — the ONLY place they are set. Amounts are in US cents.
// ---------------------------------------------------------------------------
// A "token" (3D processing token) = one generation = one 3D model.
export const PACKS = [
  { id: 'pack1', generations: 1, cents: 299, label: '1 token' },
  { id: 'pack2', generations: 2, cents: 499, label: '2 tokens' },
  { id: 'pack3', generations: 3, cents: 699, label: '3 tokens', note: 'Try different outfits or different people' },
];
// "Choose your own quantity": a whole number of tokens, priced per token.
export const CUSTOM_PACK = { id: 'custom', min: 4, max: 20, centsEach: 233 };

export const PRINT_SIZES = [
  { id: 'in3', label: '3 inches', cents: 12900 },
  { id: 'in4', label: '4 inches', cents: 19900 },
  { id: 'in5', label: '5 inches', cents: 26900 },
  { id: 'in6', label: '6 inches', cents: 36900 },
  { id: 'in7', label: '7 inches', cents: 42900 },
  { id: 'in8', label: '8 inches', cents: 52900 },
];

// The full-quality 3D model file. Free for anyone who ordered a print of it.
export const DOWNLOAD = { cents: 9900, label: '3D model file' };

export function pricing() {
  return {
    currency: 'USD', packs: PACKS, customPack: CUSTOM_PACK, printSizes: PRINT_SIZES, download: DOWNLOAD,
    provider: paymentProvider(), salesTax: { CA: salesTaxPercentFor('CA') || null },
  };
}

// Every checkout needs the customer's explicit "I agree" (Terms, Privacy and
// the all-sales-final policy). What they agreed to, and when, is saved on the
// payment as proof. Bump TERMS_VERSION whenever the Terms change.
export const TERMS_VERSION = '2026-12-07.2';
export function agreementFrom(body, userAgent) {
  if (body?.agree !== true) throw httpError(400, 'Please check the box to agree to the Terms and the no-refund policy.');
  return { termsVersion: TERMS_VERSION, noRefundPolicy: true, at: now(), userAgent: String(userAgent || '').slice(0, 300) };
}

// The pack a checkout is for: a fixed pack, or a custom quantity of tokens.
function packFor(packId, qty) {
  if (packId === CUSTOM_PACK.id) {
    const n = Number(qty);
    if (!Number.isInteger(n) || n < CUSTOM_PACK.min || n > CUSTOM_PACK.max) return null;
    return { id: CUSTOM_PACK.id, generations: n, cents: n * CUSTOM_PACK.centsEach, label: `${n} tokens` };
  }
  return PACKS.find((p) => p.id === packId) || null;
}

// California sales tax on PRINTS shipped to CA addresses. The rate comes from
// the owner's accountant and is set on Railway as SALES_TAX_CA_PERCENT (e.g.
// 7.75). Unset → no tax is added. Generation packs (digital) are never taxed
// here, and neither are prints shipped to other states.
export function salesTaxPercentFor(state) {
  if (state !== 'CA') return 0;
  const n = Number(String(process.env.SALES_TAX_CA_PERCENT || '').trim());
  return Number.isFinite(n) && n > 0 && n < 20 ? n : 0;
}

// Which payment provider takes the money: 'square' (the real gateway) or
// 'test' (free test button, for development only). Set PAYMENTS_PROVIDER
// explicitly; if it's unset, Square is used as soon as its keys are present.
// Card/bank details are NEVER entered on our own pages — only on Square's.
export function paymentProvider() {
  const v = (process.env.PAYMENTS_PROVIDER || '').trim().toLowerCase();
  if (v) return v;
  return squareConfigured() ? 'square' : 'test';
}

// ---------------------------------------------------------------------------
// Tiny JSON stores (same pattern as jobs)
// ---------------------------------------------------------------------------
const DATA = path.resolve('data');
function store(name) {
  const dir = path.join(DATA, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, `${id}.json`);
  return {
    get(id) {
      if (!/^[a-f0-9]{12}$/.test(String(id))) return null;
      try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; }
    },
    save(obj) {
      fs.writeFileSync(file(obj.id) + '.tmp', JSON.stringify(obj, null, 2));
      fs.renameSync(file(obj.id) + '.tmp', file(obj.id));
      return obj;
    },
    list() {
      return fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
        .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } })
        .filter(Boolean);
    },
  };
}
const passes = store('passes');
const payments = store('payments');
const newId = () => crypto.randomBytes(6).toString('hex');
const newToken = () => crypto.randomBytes(16).toString('hex');
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Passes = a customer's paid generations. Reached by a private link
// (pass id + token), no password. The email is where the link is sent.
// ---------------------------------------------------------------------------
export function getPass(id) { return passes.get(id); }
export function ownsPass(pass, token) {
  if (!pass || !pass.token || typeof token !== 'string' || token.length !== pass.token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(pass.token));
}
export function remaining(pass) { return pass ? Math.max(0, pass.credits - pass.used) : 0; }

// Use one generation. Returns false when none are left. Node runs this
// synchronously, so two requests can't both take the last credit.
export function useCredit(passId, jobId, why) {
  const pass = passes.get(passId);
  if (!pass || remaining(pass) < 1) return false;
  pass.used += 1;
  pass.history.push({ at: now(), jobId, change: -1, why });
  if (!pass.jobs.includes(jobId)) pass.jobs.push(jobId);
  passes.save(pass);
  return true;
}

// Give a generation back (e.g. the upload was rejected after it was charged).
export function refundCredit(passId, jobId, why) {
  const pass = passes.get(passId);
  if (!pass) return;
  pass.used = Math.max(0, pass.used - 1);
  pass.history.push({ at: now(), jobId, change: +1, why });
  passes.save(pass);
}

export function publicPass(pass) {
  return {
    id: pass.id,
    email: pass.email,
    credits: pass.credits,
    used: pass.used,
    remaining: remaining(pass),
    paid: pass.paid,
    jobs: pass.jobs.map((id) => getJob(id)).filter(Boolean).map((j) => ({
      id: j.id, token: j.token, status: j.status, engine: j.engine, subject: j.subject,
      createdAt: j.createdAt, printOrder: j.printOrder ? { size: j.printOrder.size, status: j.printOrder.status } : null,
    })),
  };
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,185}\.[^\s@]{2,}$/;
export function validEmail(e) { return typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e.trim()); }

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
// Buying a generation pack. An existing pass can be topped up.
// Short ids only (e.g. 'model2', 'figurine-v3'); anything else is dropped.
const cap = (v) => (typeof v === 'string' && /^[a-z0-9-]{1,30}$/i.test(v) ? v : null);

export function startPackCheckout({ packId, qty, email, engine, subject, topUpPassId, topUpToken, draftJobId, draftToken, agreement }) {
  const pack = packFor(packId, qty);
  if (!pack) throw httpError(400, packId === CUSTOM_PACK.id ? `Please choose between ${CUSTOM_PACK.min} and ${CUSTOM_PACK.max} tokens.` : 'Please choose a pack.');
  // Photos already uploaded as an unpaid draft: generation starts once paid.
  let draft = null;
  if (draftJobId) {
    draft = getJob(draftJobId);
    if (!draft || !ownsPass({ token: draft.token || '' }, draftToken) || draft.status !== 'draft') throw httpError(409, 'Your photos expired. Please upload them again.');
  }
  // Every checkout needs the customer's email, typed by them each time.
  if (!validEmail(email)) throw httpError(400, 'Please enter a valid email address.');
  email = email.trim().toLowerCase();
  let pass = topUpPassId ? passes.get(topUpPassId) : null;
  if (topUpPassId && !ownsPass(pass, topUpToken)) throw httpError(403, 'Forbidden');
  if (pass && pass.email !== email) {
    // A returning customer may give a newer address: use it from now on.
    pass.email = email;
    passes.save(pass);
  }
  if (!pass) {
    pass = passes.save({
      id: newId(), token: newToken(), email,
      credits: 0, used: 0, paid: false, jobs: [], history: [], createdAt: now(),
    });
  }
  const payment = payments.save({
    id: newId(), token: newToken(), kind: 'pack', status: 'pending', provider: paymentProvider(),
    cents: pack.cents, currency: 'USD', description: `${pack.label} (3D processing)`,
    passId: pass.id, packId: pack.id, generations: pack.generations, email: pass.email, agreement: agreement || null,
    // where to send the customer after paying
    next: { engine: cap(engine), subject: cap(subject), draftJobId: draft ? draft.id : null },
    createdAt: now(),
  });
  return { payment, pass };
}

// Ordering a 3D print of a finished model.
export function startPrintCheckout(job, { sizeId, shipping, email, agreement }) {
  const size = PRINT_SIZES.find((s) => s.id === sizeId);
  if (!size) throw httpError(400, 'Please choose a size.');
  if (!validEmail(email)) throw httpError(400, 'Please enter a valid email address.');
  if (!['preview_ready', 'done'].includes(job.status) || !job.files?.preview) {
    throw httpError(409, 'This model is not ready to print.');
  }
  if (job.printOrder?.status === 'paid') throw httpError(409, 'This model has already been ordered.');
  const ship = cleanShipping(shipping);
  const taxPercent = salesTaxPercentFor(ship.state);
  const payment = payments.save({
    id: newId(), token: newToken(), kind: 'print', status: 'pending', provider: paymentProvider(),
    cents: size.cents, currency: 'USD', description: `3D printed figurine, ${size.label}`,
    // Tax is charged on top of the price; Square shows it as its own line.
    taxPercent, taxCents: Math.round((size.cents * taxPercent) / 100),
    jobId: job.id, sizeId: size.id, sizeLabel: size.label, shipping: ship, agreement: agreement || null,
    // Snapshot for the sales page (who bought what).
    email: email.trim().toLowerCase(),
    engine: job.engine || null, subject: job.subject || null,
    createdAt: now(),
  });
  update(job.id, { printOrder: { size: size.label, sizeId: size.id, cents: size.cents, shipping: ship, status: 'awaiting_payment', paymentId: payment.id, createdAt: now() } });
  return { payment };
}

// The full-quality 3D file can be downloaded once it's paid for, or for free
// by someone who ordered a print of this model.
export function downloadUnlocked(job) {
  if (!job) return false;
  if (job.printOrder?.status === 'paid') return true;
  const pid = job.downloadPaid?.paymentId;
  if (!pid) return false;
  const p = payments.get(pid);
  return !!p && p.status === 'paid' && p.refundStatus !== 'refunded';
}

// Buying the 3D model file of a finished model.
export function startDownloadCheckout(job, { email, agreement }) {
  if (!validEmail(email)) throw httpError(400, 'Please enter a valid email address.');
  if (!['preview_ready', 'done'].includes(job.status) || !job.files?.preview) {
    throw httpError(409, 'This model is not ready yet.');
  }
  if (downloadUnlocked(job)) throw httpError(409, 'You already have this file. Use the Download button.');
  const payment = payments.save({
    id: newId(), token: newToken(), kind: 'download', status: 'pending', provider: paymentProvider(),
    cents: DOWNLOAD.cents, currency: 'USD', description: 'Your 3D model file (download)',
    jobId: job.id, email: email.trim().toLowerCase(), agreement: agreement || null,
    engine: job.engine || null, subject: job.subject || null,
    createdAt: now(),
  });
  return { payment };
}

// US shipping only for now. Every field is trimmed and length-capped.
function cleanShipping(s = {}) {
  const f = (k, max = 100) => String(s[k] || '').trim().slice(0, max);
  const out = { name: f('name'), line1: f('line1'), line2: f('line2'), city: f('city', 60), state: f('state', 2).toUpperCase(), zip: f('zip', 10), phone: f('phone', 25) };
  if (!out.name || !out.line1 || !out.city || !/^[A-Z]{2}$/.test(out.state) || !/^\d{5}(-\d{4})?$/.test(out.zip)) {
    throw httpError(400, 'Please fill in your full US shipping address (name, street, city, 2-letter state, ZIP).');
  }
  return out;
}

export function getPayment(id) { return payments.get(id); }

export function publicPayment(p) {
  return {
    id: p.id, kind: p.kind, status: p.status, cents: p.cents, currency: p.currency,
    description: p.description, provider: p.provider,
    // Square's hosted page, so a customer who came back unpaid can return to it.
    checkoutUrl: p.status === 'pending' && p.square?.url ? p.square.url : null,
  };
}

// The free test button gives away real (paid-for) generations, so on the live
// server it only works if the owner deliberately sets ALLOW_TEST_PAYMENTS=1.
export function testPaymentsAllowed() {
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_TEST_PAYMENTS === '1';
}

// ---------------------------------------------------------------------------
// Sending the customer to pay
// ---------------------------------------------------------------------------
// Returns the address the browser should open to pay for this payment.
// test   → our own test page (development only)
// square → a Square-hosted checkout page for the exact server-side price
export async function checkoutUrl(payment) {
  const provider = paymentProvider();
  if (provider === 'test') {
    if (!testPaymentsAllowed()) throw httpError(503, 'Payments are being set up. Please try again soon.');
    return `pay.html?p=${payment.id}&k=${payment.token}`;
  }
  if (provider !== 'square') throw httpError(503, 'Payments are being set up. Please try again soon.');
  // Fail closed: a half-configured Square never falls back to free test mode.
  if (!squareConfigured()) throw httpError(503, 'Payments are being set up. Please try again soon.');
  const returnUrl = `${publicBaseUrl()}/pay.html?p=${payment.id}&k=${payment.token}`;
  let link;
  try {
    link = await createPaymentLink(payment, { returnUrl });
  } catch (err) {
    console.error(`square checkout failed for payment ${payment.id}: ${err.message}`);
    throw httpError(502, 'We couldn’t open the secure payment page. Please try again in a moment.');
  }
  const p = payments.get(payment.id);
  p.provider = 'square';
  p.square = { environment: squareEnvironment(), linkId: link.linkId, orderId: link.orderId, url: link.url };
  payments.save(p);
  return link.url;
}

// ---------------------------------------------------------------------------
// Square: confirming payments (never trusts the browser or the webhook body)
// ---------------------------------------------------------------------------
// Accept a Square payment for one of ours only if Square itself reports it
// COMPLETED, for our order, at our location, for exactly our price.
function acceptSquarePayment(p, sp) {
  if (!sp || !p.square) return false;
  const problems = [];
  if (sp.order_id !== p.square.orderId) problems.push('order mismatch');
  if (process.env.SQUARE_LOCATION_ID && sp.location_id && sp.location_id !== process.env.SQUARE_LOCATION_ID) problems.push('location mismatch');
  // Expected: our price, plus sales tax if this order has it. Square works the
  // tax out itself, so allow it to round the tax by at most one cent.
  const paid = Number(sp.amount_money?.amount);
  const expected = p.cents + (p.taxCents || 0);
  const slack = p.taxPercent ? 1 : 0;
  if (!(Math.abs(paid - expected) <= slack) || sp.amount_money?.currency !== p.currency) problems.push('amount mismatch');
  if (problems.length) {
    const fresh = payments.get(p.id);
    fresh.problem = `${problems.join(', ')} (Square payment ${sp.id})`;
    payments.save(fresh);
    console.error(`square payment ${sp.id} NOT accepted for ${p.id}: ${problems.join(', ')}`);
    return false;
  }
  if (sp.status !== 'COMPLETED') return false; // APPROVED / PENDING: wait for the next update
  const fresh = payments.get(p.id);
  fresh.square = { ...fresh.square, paymentId: sp.id, receiptUrl: sp.receipt_url || null, receiptNumber: sp.receipt_number || null };
  if (fresh.taxPercent) fresh.taxCents = paid - fresh.cents; // the tax Square actually charged
  payments.save(fresh);
  fulfillPayment(p.id, sp.id);
  return true;
}

// Ask Square whether this payment's order has been paid (used when the
// customer returns from Square's page; the webhook is the other path).
export async function confirmWithSquare(p) {
  if (p.status === 'paid' || !p.square?.orderId || !squareConfigured()) return getPayment(p.id);
  const order = await retrieveOrder(p.square.orderId);
  const ids = [...new Set((order?.tenders || []).map((t) => t.payment_id || t.id).filter(Boolean))];
  for (const id of ids) {
    if (acceptSquarePayment(getPayment(p.id), await retrievePayment(id))) break;
  }
  return getPayment(p.id);
}

function findBySquare(field, value) {
  if (!value) return null;
  return payments.list().find((x) => x.square && x.square[field] === value) || null;
}

// Square webhook (signature already verified by the server).
export async function handleSquareEvent(event) {
  const type = String(event?.type || '');
  if (type === 'payment.created' || type === 'payment.updated') {
    const id = event?.data?.id || event?.data?.object?.payment?.id;
    if (!id) return 'ignored';
    const sp = await retrievePayment(id); // re-fetch: the body alone is not trusted
    const p = findBySquare('orderId', sp?.order_id);
    if (!p) return 'not ours';
    return acceptSquarePayment(p, sp) ? 'fulfilled' : 'waiting';
  }
  if (type === 'refund.created' || type === 'refund.updated') {
    const id = event?.data?.id || event?.data?.object?.refund?.id;
    if (!id) return 'ignored';
    const r = await retrieveRefund(id);
    const p = findBySquare('paymentId', r?.payment_id);
    if (!p) return 'not ours';
    recordRefund(p, r);
    return 'refund recorded';
  }
  return 'ignored';
}

// Refunds are made by the owner in the Square Dashboard; we record them so the
// sales page is accurate and a refunded print order isn't produced.
function recordRefund(p, r) {
  const fresh = payments.get(p.id);
  const refunds = (fresh.refunds || []).filter((x) => x.id !== r.id);
  refunds.push({ id: r.id, status: r.status, cents: Number(r.amount_money?.amount) || 0, at: r.updated_at || now() });
  fresh.refunds = refunds;
  const refunded = refunds.filter((x) => x.status === 'COMPLETED').reduce((sum, x) => sum + x.cents, 0);
  fresh.refundedCents = refunded;
  fresh.refundStatus = refunded <= 0 ? null : refunded >= fresh.cents + (fresh.taxCents || 0) ? 'refunded' : 'partially_refunded';
  payments.save(fresh);
  if (fresh.kind === 'print' && fresh.refundStatus === 'refunded') {
    const job = getJob(fresh.jobId);
    if (job?.printOrder?.paymentId === fresh.id) {
      update(job.id, { printOrder: { ...job.printOrder, status: 'refunded', refundedAt: now() } });
    }
  }
}

// Called exactly once when the provider confirms the money arrived (test
// mode: the test pay button; real provider: its webhook). Idempotent.
export function fulfillPayment(id, providerRef) {
  const p = payments.get(id);
  if (!p) throw httpError(404, 'Payment not found');
  if (p.status === 'paid') return p;
  p.status = 'paid';
  p.paidAt = now();
  p.providerRef = providerRef || null;
  payments.save(p);
  if (p.kind === 'pack') {
    const pass = passes.get(p.passId);
    pass.credits += p.generations;
    pass.paid = true;
    pass.history.push({ at: now(), change: +p.generations, why: `bought ${p.packId}`, paymentId: p.id });
    passes.save(pass);
    // Start the generation the customer uploaded photos for before paying.
    const draft = p.next?.draftJobId ? getJob(p.next.draftJobId) : null;
    if (draft && draft.status === 'draft' && useCredit(pass.id, draft.id, 'generation')) {
      update(draft.id, { status: 'uploaded', passId: pass.id });
      startFlow3(draft.id, draft.draftFiles || []).catch(() => {});
    }
    emailPackPaid(p);
  } else if (p.kind === 'print') {
    // Built from THIS payment (its size and address), in case the customer
    // started a second checkout afterwards and then paid the first one.
    const job = getJob(p.jobId);
    // A second, older checkout for the same model paid after the first: keep
    // the order that's already placed and flag this one for a refund.
    if (job.printOrder?.status === 'paid' && job.printOrder.paymentId !== p.id) {
      const fresh = payments.get(p.id);
      fresh.problem = `Duplicate print payment: model already ordered with payment ${job.printOrder.paymentId}. Refund this one in Square.`;
      payments.save(fresh);
      return fresh;
    }
    const size = PRINT_SIZES.find((z) => z.id === p.sizeId);
    update(p.jobId, {
      status: 'done',
      approvedAt: now(),
      printOrder: {
        ...(job.printOrder || {}),
        size: p.sizeLabel || size?.label, sizeId: p.sizeId, cents: p.cents,
        shipping: p.shipping || job.printOrder?.shipping,
        status: 'paid', paymentId: p.id, paidAt: now(),
      },
    });
    emailPrintPaid(p);
  } else if (p.kind === 'download') {
    const job = getJob(p.jobId);
    // Already unlocked (another $99 payment, or a paid print that includes the
    // file): keep the first one and flag this payment for a refund.
    const already = job && (downloadUnlocked(job) && job.downloadPaid?.paymentId !== p.id);
    if (already) {
      const fresh = payments.get(p.id);
      fresh.problem = job.downloadPaid?.paymentId
        ? `Duplicate 3D file payment: already paid with payment ${job.downloadPaid.paymentId}. Refund this one in Square.`
        : 'Paid for the 3D file, but it is free with this model’s print order. Refund this one in Square.';
      payments.save(fresh);
      return fresh;
    }
    if (job) update(job.id, { downloadPaid: { paymentId: p.id, paidAt: now() } });
    emailDownloadPaid(p);
  }
  return p;
}

// Where the customer lands after paying.
export function afterPaymentUrl(p) {
  if (p.kind === 'pack') {
    const pass = passes.get(p.passId);
    const draft = p.next?.draftJobId ? getJob(p.next.draftJobId) : null;
    if (draft && draft.status !== 'draft') {
      return `review.html?job=${draft.id}&t=${draft.token}&pass=${pass.id}&pt=${pass.token}`;
    }
    const q = new URLSearchParams({ pass: pass.id, pt: pass.token });
    if (p.next?.engine) q.set('engine', p.next.engine);
    if (p.next?.subject) q.set('subject', p.next.subject);
    return (p.next?.engine ? 'flow3.html?' : 'pass.html?') + q;
  }
  const job = getJob(p.jobId);
  const pass = job.passId ? passes.get(job.passId) : null;
  return `review.html?job=${job.id}&t=${job.token}` + (pass ? `&pass=${pass.id}&pt=${pass.token}` : '');
}

export function listPayments() { return payments.list(); }
export function listPasses() { return passes.list(); }

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
