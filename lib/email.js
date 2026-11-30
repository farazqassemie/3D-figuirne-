// ---------------------------------------------------------------------------
// Sending email through Resend (resend.com). Plain HTTPS, no extra package.
//
// Settings (Railway → Variables):
//   RESEND_API_KEY   the Resend API key (secret; never logged or returned)
//   EMAIL_FROM       e.g. "Print3D Productions <orders@3dhqsd.com>"
//                    (the domain must be verified in Resend)
//   EMAIL_REPLY_TO   where customer replies go (default: the legal contact email)
//   ORDERS_NOTIFY_EMAIL  where new print orders are announced (default: same)
//
// If these aren't set, nothing is sent and the site works as before. Sending
// never blocks or breaks a payment or a generation: failures are only logged
// (without the customer's address).
// ---------------------------------------------------------------------------
import { publicBaseUrl } from './square.js';

const contactEmail = () => (process.env.LEGAL_CONTACT_EMAIL || 'team@3dhqsd.com').trim();

export function emailConfigured() {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && publicBaseUrl());
}

export function replyTo() { return (process.env.EMAIL_REPLY_TO || contactEmail()).trim(); }
export function ordersNotifyEmail() { return (process.env.ORDERS_NOTIFY_EMAIL || contactEmail()).trim(); }

function apiBase() {
  // A local fake email server can be used for automated tests, never in production.
  if (process.env.EMAIL_API_BASE && process.env.NODE_ENV !== 'production') return process.env.EMAIL_API_BASE;
  return 'https://api.resend.com';
}

// Escape anything customer-typed before it goes into an email's HTML.
export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// One simple, readable layout for every email.
export function layout({ title, intro, rows = [], button, after = '' }) {
  const table = rows.length
    ? '<table style="border-collapse:collapse;margin:16px 0;font-size:15px">' +
      rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#5d6e6a">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('') +
      '</table>'
    : '';
  const btn = button
    ? `<p style="margin:24px 0"><a href="${esc(button.url)}" style="background:#0f766e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">${esc(button.label)}</a></p>` +
      `<p style="font-size:12px;color:#5d6e6a">If the button doesn’t work, copy this link into your browser:<br>${esc(button.url)}</p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2a27">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="background:#fff;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0">${intro}</p>
${table}${btn}${after}
</div>
<p style="font-size:12px;color:#5d6e6a;line-height:1.5;margin:16px 4px">This link is private: anyone who has it can see your models, so please don’t share it. Questions? Just reply to this email.<br>Print3d Productions LLC · 4335 Nobel Drive, #97, San Diego, CA 92122</p>
</div></body></html>`;
}

// Sends one email. Returns true if Resend accepted it. Never throws.
// idempotencyKey: the same key twice → Resend sends only once (safe retries).
export async function sendEmail(msg) {
  return (await sendEmailDetailed(msg)).ok;
}

// Same, but says why it failed (for the owner's "send test email" button).
export async function sendEmailDetailed({ to, subject, html, text, idempotencyKey }) {
  if (!emailConfigured()) return { ok: false, error: 'Email is not set up (RESEND_API_KEY / EMAIL_FROM missing on Railway).' };
  if (!to) return { ok: false, error: 'No recipient.' };
  try {
    const res = await fetch(apiBase() + '/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) } : {}),
      },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], reply_to: replyTo(), subject, html, text }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      const why = `Resend ${res.status} ${String(d.name || '')} ${String(d.message || '').slice(0, 200)}`.trim();
      console.error(`email "${subject}" not sent: ${why}`);
      return { ok: false, error: why };
    }
    return { ok: true };
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'timeout' : 'network error';
    console.error(`email "${subject}" not sent: ${why}`);
    return { ok: false, error: `Resend not reachable (${why})` };
  }
}
