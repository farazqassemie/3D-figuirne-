// The emails the site sends, and when:
//   1. A generation pack is paid        → customer: their private link
//   2. A 3D model finished generating   → customer: "your model is ready" + link
//   3. The 3D model file is paid        → customer: download link
//   4. A print order is paid            → customer: order confirmation
//                                       → owner: new order alert (no private links)
//   5. A generation failed on our/the AI provider's side
//                                       → owner: VERY IMPORTANT failed-generation alert
// Each is sent at most once per event (Resend idempotency keys) and never
// blocks the payment or generation that triggered it.
import { sendEmail, layout, esc, emailConfigured, ordersNotifyEmail } from './email.js';
import { publicBaseUrl } from './square.js';
import { getJob } from './store.js';
import { getPass } from './commerce.js';

const money = (c) => '$' + (c / 100).toFixed(2);
const base = () => publicBaseUrl();
const passUrl = (pass) => `${base()}/pass.html?pass=${pass.id}&pt=${pass.token}`;
const modelUrl = (job, pass) =>
  `${base()}/review.html?job=${job.id}&t=${job.token}` + (pass ? `&pass=${pass.id}&pt=${pass.token}` : '');

function run(promise) { promise.catch(() => {}); }

const ENGINE_NAME = { 'fal-rodin': 'Model 1 (Rodin / fal.ai)', hi3d: 'Model 2 (Hi3D)', mock: 'mock (test)' };
const SUBJECT_NAME = { figurine: 'Full figurine v2.1', 'figurine-v3': 'Full figurine v3.0', portrait: 'Portrait' };

// Owner alert when a generation fails on our side or the AI provider's side
// (not for unusable customer photos). One email per failed run. No private
// links or tokens in it: open the job from the admin page.
export function emailOwnerFailedGeneration(jobId) {
  if (!emailConfigured()) return;
  const job = getJob(jobId);
  if (!job) return;
  const pass = job.passId ? getPass(job.passId) : null;
  const retries = Number(job.freeRetries) || 0;
  const rows = [
    ['Model (job)', job.id],
    ['Option', SUBJECT_NAME[job.subject] || job.subject || '—'],
    ['AI engine', ENGINE_NAME[job.providers?.preview] || job.providers?.preview || '—'],
    ['Customer email', pass?.email || '— (owner test run)'],
    ['Free retries used', `${retries} of 2`],
    ['Error', String(job.error || 'unknown').slice(0, 500)],
    ['When', new Date().toISOString()],
  ];
  run(sendEmail({
    to: ordersNotifyEmail(),
    idempotencyKey: `failed-gen-${job.id}-${Date.now()}`,
    subject: `⚠️ VERY IMPORTANT: failed generation (${job.id})`,
    html: layout({
      title: 'VERY IMPORTANT: a generation failed',
      intro: 'A customer’s 3D model failed on our side or the AI provider’s side (not because of their photos). They can retry for free up to 2 times. ' +
        (retries >= 2 ? '<b>They have used both free retries: please email them and help.</b>' : 'Keep an eye on it; if it keeps failing, contact the customer.') +
        ' Also check Hi3D Task Records that the failed task’s credits were refunded.',
      rows,
      after: `<p style="font-size:13px">Admin: ${esc(base())}/admin.html (add your admin token)</p>`,
    }),
    text: `VERY IMPORTANT: a generation failed\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nAdmin: ${base()}/admin.html`,
  }));
}

export function emailPackPaid(payment) {
  if (!emailConfigured()) return;
  const pass = getPass(payment.passId);
  const to = payment.email || pass?.email;
  if (!pass || !to) return;
  const url = passUrl(pass);
  const left = Math.max(0, pass.credits - pass.used);
  run(sendEmail({
    to,
    idempotencyKey: `pack-paid-${payment.id}`,
    subject: 'Your 3D figurine link',
    html: layout({
      title: 'Thank you, your payment went through',
      intro: 'Here is your private link. Use it any time to see your 3D models, order a printed figurine, or make more.',
      rows: [['Bought', payment.description || `${payment.generations} token(s)`], ['Paid', money(payment.cents)], ['Tokens left', String(left)]],
      button: { label: 'Open my models', url },
      after: '<p style="font-size:13px;color:#5d6e6a">Square emails your payment receipt separately. If you uploaded photos before paying, your model is being made now; we’ll email you when it’s ready.</p>',
    }),
    text: `Thank you, your payment went through.\n\nYour private link (keep it safe):\n${url}\n\nBought: ${payment.description}\nPaid: ${money(payment.cents)}\nTokens left: ${left}\n\nQuestions? Just reply to this email.`,
  }));
}

export function emailModelReady(jobId) {
  if (!emailConfigured()) return;
  const job = getJob(jobId);
  const pass = job?.passId ? getPass(job.passId) : null;
  if (!job || !pass?.email) return; // owner test runs have no customer
  const url = modelUrl(job, pass);
  run(sendEmail({
    to: pass.email,
    // One email per finished run (a regenerate is a new run).
    idempotencyKey: `model-ready-${job.id}-${Date.now()}`,
    subject: 'Your 3D model is ready',
    html: layout({
      title: 'Your 3D model is ready',
      intro: 'Your AI-generated 3D model has finished. Open it to spin it around, order it as a printed figurine, or buy the 3D file.',
      button: { label: 'See my 3D model', url },
      after: '<p style="font-size:13px;color:#5d6e6a">The model is a large file, so it can take up to a minute to appear.</p>',
    }),
    text: `Your 3D model is ready.\n\nOpen it here:\n${url}\n\nIt can take up to a minute to load.\n\nQuestions? Just reply to this email.`,
  }));
}

export function emailDownloadPaid(payment) {
  if (!emailConfigured()) return;
  const job = getJob(payment.jobId);
  if (!job || !payment.email) return;
  const pass = job.passId ? getPass(job.passId) : null;
  const url = modelUrl(job, pass);
  run(sendEmail({
    to: payment.email,
    idempotencyKey: `download-paid-${payment.id}`,
    subject: 'Your 3D model file is ready to download',
    html: layout({
      title: 'Thank you, your 3D file is unlocked',
      intro: 'Open your model page and press “Download GLB” or “Download OBJ (.zip)”, whichever your 3D program or printer asks for. You can download it again any time from the same page.',
      rows: [['Bought', payment.description || '3D model file'], ['Paid', money(payment.cents)]],
      button: { label: 'Download my 3D file', url },
      after: '<p style="font-size:13px;color:#5d6e6a">Square emails your payment receipt separately.</p>',
    }),
    text: `Thank you, your 3D model file is unlocked.\n\nDownload it here (press "Download GLB" or "Download OBJ (.zip)"):\n${url}\n\nPaid: ${money(payment.cents)}\n\nQuestions? Just reply to this email.`,
  }));
}

export function emailPrintPaid(payment) {
  if (!emailConfigured()) return;
  const job = getJob(payment.jobId);
  if (!job) return;
  const pass = job.passId ? getPass(job.passId) : null;
  const to = payment.email || pass?.email;
  const s = payment.shipping || {};
  const shipTo = [s.name, s.line1, s.line2, `${s.city || ''}, ${s.state || ''} ${s.zip || ''}`].filter((x) => x && x.trim() && x.trim() !== ',').join(', ');
  const tax = payment.taxCents || 0;
  const paidLabel = tax ? `${money(payment.cents + tax)} (incl. ${money(tax)} sales tax)` : money(payment.cents);
  const rows = [['Order', payment.id], ['Size', payment.sizeLabel || ''], ['Paid', paidLabel], ['Ships to', shipTo], ['Shipping', 'Invoiced separately by email'], ['Delivery', s.state === 'CA' ? 'Up to 28 business days' : 'Up to 28 business days + shipping time to your state']];
  if (to) {
    const url = modelUrl(job, pass);
    run(sendEmail({
      to,
      idempotencyKey: `print-paid-${payment.id}`,
      subject: 'Your figurine order is confirmed',
      html: layout({
        title: 'Your figurine order is confirmed',
        intro: 'Thank you! Your custom figurine is now going into production. We’ll let you know if anything changes with your delivery.',
        rows,
        button: { label: 'View my order', url },
        after: '<p style="font-size:13px;color:#5d6e6a">Each figurine is custom-made: all sales are final (no cancellations, returns or refunds), as agreed at checkout. Shipping is not included: we’ll email you a separate invoice for shipping, and your figurine ships once it’s paid. Square emails your payment receipt separately.</p>',
      }),
      text: `Your figurine order is confirmed.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nView your order:\n${url}\n\nQuestions? Just reply to this email.`,
    }));
  }
  // Owner alert: no private links or customer tokens in it.
  run(sendEmail({
    to: ordersNotifyEmail(),
    idempotencyKey: `print-alert-${payment.id}`,
    subject: `New figurine order: ${payment.sizeLabel || ''}, ${money(payment.cents)}`,
    html: layout({
      title: 'New figurine order',
      intro: `A customer paid for a print. Next: send them a shipping invoice from Square (Invoices) for their address, then produce and ship once it's paid. Open the admin page to see the model and photos.`,
      rows: [...rows, ['Customer email', to || '—'], ['Model (job)', job.id]],
      after: `<p style="font-size:13px">Admin: ${esc(base())}/admin.html (add your admin token)</p>`,
    }),
    text: `New figurine order\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\nCustomer email: ${to || '—'}\nModel (job): ${job.id}`,
  }));
}
