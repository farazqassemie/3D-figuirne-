import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Square (squareup.com) — the payment gateway.
//
// How money is taken (PCI-friendly: card details never touch our server):
//   1. We create a Square-hosted "payment link" for the exact price we set
//      server-side (POST /v2/online-checkout/payment-links).
//   2. The customer pays on Square's own page (checkout.square.site).
//   3. Square tells us it was paid, two independent ways:
//        - a signed webhook (payment.created / payment.updated), and
//        - the customer's return to pay.html, which asks the server to check.
//      Either way the server RE-FETCHES the payment from Square's API and only
//      fulfils it if Square says COMPLETED for the exact amount and currency.
//      Nothing in the browser or the webhook body is trusted on its own.
//
// Secrets live only in environment variables (Railway → Variables):
//   SQUARE_ACCESS_TOKEN          app access token (sandbox or production)
//   SQUARE_LOCATION_ID           the Square location that receives the money
//   SQUARE_ENVIRONMENT           sandbox | production   (default sandbox)
//   SQUARE_WEBHOOK_SIGNATURE_KEY from the webhook subscription
//   PUBLIC_BASE_URL              e.g. https://3d-figuirne-production.up.railway.app
//   SQUARE_WEBHOOK_URL           optional; default PUBLIC_BASE_URL + /api/webhooks/square
// The access token is never logged, returned or sent anywhere except Square.
// ---------------------------------------------------------------------------

const SQUARE_VERSION = process.env.SQUARE_VERSION || '2026-11-18';

export function squareEnvironment() {
  return (process.env.SQUARE_ENVIRONMENT || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
}

export function squareConfigured() {
  return !!(process.env.SQUARE_ACCESS_TOKEN && process.env.SQUARE_LOCATION_ID && publicBaseUrl());
}

// The site's own public address, from configuration ONLY — never from the
// request's Host header (which an attacker controls) — so Square can only ever
// send customers back to our real site.
export function publicBaseUrl() {
  const raw = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const local = ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol !== 'https:' && !local) return '';
    return u.origin;
  } catch {
    return '';
  }
}

export function webhookUrl() {
  return (process.env.SQUARE_WEBHOOK_URL || '').trim() || (publicBaseUrl() ? publicBaseUrl() + '/api/webhooks/square' : '');
}

function apiBase() {
  // A local fake Square server can be used for automated tests, never in production.
  if (process.env.SQUARE_API_BASE && process.env.NODE_ENV !== 'production') return process.env.SQUARE_API_BASE;
  return squareEnvironment() === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com';
}

async function sq(method, path, body) {
  let res;
  try {
    res = await fetch(apiBase() + path, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`,
        'Square-Version': SQUARE_VERSION,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new Error(`Square is not reachable right now (${err.name === 'TimeoutError' ? 'timeout' : 'network error'})`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.errors?.[0];
    // Square's error text never contains our token; still, keep it short.
    const err = new Error(`Square error ${res.status}${e ? `: ${e.code} ${String(e.detail || '').slice(0, 200)}` : ''}`);
    err.squareCode = e?.code;
    throw err;
  }
  return data;
}

// Create the Square-hosted checkout page for one of our payments.
// The price is the one stored on OUR payment record (set from lib/commerce.js),
// never anything the browser sent.
export async function createPaymentLink(payment, { buyerEmail, returnUrl }) {
  try {
    return await createLink(payment, { buyerEmail, returnUrl }, '');
  } catch (err) {
    // Square refuses some addresses it considers invalid. Never block the sale
    // over that: open the checkout without the prefilled email instead (the
    // customer types it on Square's page). A different idempotency key, because
    // the request body is different.
    if (buyerEmail && err.squareCode === 'INVALID_EMAIL_ADDRESS') {
      return createLink(payment, { returnUrl }, '-ne');
    }
    throw err;
  }
}

async function createLink(payment, { buyerEmail, returnUrl }, keySuffix) {
  const body = {
    // Same key on a retry → Square returns the same link instead of a second one.
    idempotency_key: `fig-${payment.id}-${payment.token.slice(0, 12)}${keySuffix}`,
    order: {
      location_id: process.env.SQUARE_LOCATION_ID,
      reference_id: payment.id, // max 40 chars; ours is 12
      line_items: [
        {
          name: payment.description.slice(0, 500),
          quantity: '1',
          base_price_money: { amount: payment.cents, currency: payment.currency },
        },
      ],
      metadata: { figurine_payment_id: payment.id, kind: payment.kind },
      // California sales tax on prints shipped to CA (see salesTaxPercentFor).
      ...(payment.taxPercent > 0
        ? { taxes: [{ uid: 'sales-tax', name: `California sales tax (${payment.taxPercent}%)`, percentage: String(payment.taxPercent), scope: 'ORDER', type: 'ADDITIVE' }] }
        : {}),
    },
    checkout_options: {
      redirect_url: returnUrl,
      allow_tipping: false,
      ask_for_shipping_address: false, // print orders collect the address on our page
      enable_coupon: false,
      enable_loyalty: false,
      merchant_support_email: process.env.LEGAL_CONTACT_EMAIL || 'team@3dhqsd.com',
    },
    ...(buyerEmail ? { pre_populated_data: { buyer_email: buyerEmail } } : {}),
    payment_note: `Figurine ${payment.kind} ${payment.id}`,
  };
  const data = await sq('POST', '/v2/online-checkout/payment-links', body);
  const link = data.payment_link || {};
  if (!link.url || !link.order_id) throw new Error('Square returned no checkout link');
  return { url: link.url, linkId: link.id, orderId: link.order_id };
}

export async function retrievePayment(id) {
  if (!/^[A-Za-z0-9_-]{1,192}$/.test(String(id))) throw new Error('bad payment id');
  return (await sq('GET', `/v2/payments/${id}`)).payment;
}

export async function retrieveRefund(id) {
  if (!/^[A-Za-z0-9_-]{1,192}$/.test(String(id))) throw new Error('bad refund id');
  return (await sq('GET', `/v2/refunds/${id}`)).refund;
}

export async function retrieveOrder(id) {
  if (!/^[A-Za-z0-9_-]{1,192}$/.test(String(id))) throw new Error('bad order id');
  return (await sq('GET', `/v2/orders/${id}`)).order;
}

// Square signs each webhook: base64( HMAC-SHA256( key, notificationUrl + rawBody ) ).
// Constant-time comparison so the check can't be timed.
export function verifyWebhookSignature(rawBody, signature) {
  const key = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const url = webhookUrl();
  if (!key || !url || !signature || !Buffer.isBuffer(rawBody)) return false;
  const expected = crypto.createHmac('sha256', key).update(url).update(rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
