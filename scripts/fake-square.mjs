// Fake Square API for local tests only. Mimics the endpoints the app uses and
// sends signed webhooks exactly like Square (base64 HMAC-SHA256 of url+body).
import http from 'http';
import crypto from 'crypto';

const KEY = 'testkey';
const HOOK = 'http://localhost:3000/api/webhooks/square';
const orders = {}, pays = {}, refunds = {}, idem = {};
const seen = { auth: [], versions: [] };
let n = 0;
const id = (p) => p + '_' + (++n) + crypto.randomBytes(3).toString('hex');

async function hook(type, obj, { badSig = false } = {}) {
  const body = JSON.stringify({ merchant_id: 'M1', type, event_id: crypto.randomUUID(), created_at: new Date().toISOString(),
    data: { type: type.split('.')[0], id: obj.id, object: { [type.split('.')[0]]: obj } } });
  const sig = crypto.createHmac('sha256', badSig ? 'wrong' : KEY).update(HOOK + body).digest('base64');
  const r = await fetch(HOOK, { method: 'POST', headers: { 'content-type': 'application/json', 'x-square-hmacsha256-signature': sig }, body });
  return { status: r.status, body: await r.text() };
}

const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/v2/')) { seen.auth.push(req.headers.authorization); seen.versions.push(req.headers['square-version']); }
  let m;
  if (req.method === 'POST' && u.pathname === '/v2/online-checkout/payment-links') {
    if (idem[body.idempotency_key]) return send(res, 200, idem[body.idempotency_key]);
    if (/@example\.com$/i.test(body.pre_populated_data?.buyer_email || '')) return send(res, 400, { errors: [{ code: 'INVALID_EMAIL_ADDRESS', detail: 'Invalid email address.' }] });
    const oid = id('ORD');
    const li = body.order.line_items[0];
    orders[oid] = { id: oid, location_id: body.order.location_id, reference_id: body.order.reference_id, line_items: body.order.line_items,
      total: Number(li.base_price_money.amount) + Math.round(Number(li.base_price_money.amount) * Number(body.order.taxes?.[0]?.percentage || 0) / 100), currency: li.base_price_money.currency, tenders: [], state: 'OPEN', redirect: body.checkout_options.redirect_url, request: body };
    const out = { payment_link: { id: id('PL'), url: `http://localhost:4100/checkout/${oid}`, order_id: oid } };
    idem[body.idempotency_key] = out;
    return send(res, 200, out);
  }
  if (req.method === 'GET' && (m = u.pathname.match(/^\/v2\/orders\/(.+)$/))) return orders[m[1]] ? send(res, 200, { order: orders[m[1]] }) : send(res, 404, { errors: [{ code: 'NOT_FOUND' }] });
  if (req.method === 'GET' && (m = u.pathname.match(/^\/v2\/payments\/(.+)$/))) return pays[m[1]] ? send(res, 200, { payment: pays[m[1]] }) : send(res, 404, { errors: [{ code: 'NOT_FOUND' }] });
  if (req.method === 'GET' && (m = u.pathname.match(/^\/v2\/refunds\/(.+)$/))) return refunds[m[1]] ? send(res, 200, { refund: refunds[m[1]] }) : send(res, 404, { errors: [{ code: 'NOT_FOUND' }] });
  // --- test controls ---
  // Pay an order. ?amount= overrides (tamper test); ?nohook=1 skips the webhook; ?status=
  if (req.method === 'POST' && (m = u.pathname.match(/^\/test\/pay\/(.+)$/))) {
    const o = orders[m[1]];
    const pid = id('PAY');
    pays[pid] = { id: pid, order_id: o.id, location_id: u.searchParams.get('loc') || o.location_id, status: u.searchParams.get('status') || 'COMPLETED',
      amount_money: { amount: Number(u.searchParams.get('amount') || o.total), currency: o.currency }, receipt_url: 'https://squareup.com/receipt/preview/' + pid, receipt_number: pid.slice(-4) };
    o.tenders.push({ id: pid, payment_id: pid });
    const h = u.searchParams.get('nohook') ? null : await hook('payment.updated', pays[pid]);
    return send(res, 200, { paymentId: pid, hook: h, redirect: o.redirect });
  }
  if (req.method === 'POST' && (m = u.pathname.match(/^\/test\/refund\/(.+)$/))) {
    const p = pays[m[1]];
    const rid = id('REF');
    refunds[rid] = { id: rid, payment_id: p.id, order_id: p.order_id, status: 'COMPLETED', amount_money: { amount: Number(u.searchParams.get('amount') || p.amount_money.amount), currency: 'USD' }, updated_at: new Date().toISOString() };
    return send(res, 200, { refundId: rid, hook: await hook('refund.updated', refunds[rid]) });
  }
  if (req.method === 'POST' && u.pathname === '/test/badsig') return send(res, 200, await hook('payment.updated', { id: 'x' }, { badSig: true }));
  if (req.method === 'GET' && u.pathname === '/test/seen') return send(res, 200, { auth: [...new Set(seen.auth)], versions: [...new Set(seen.versions)], orders: Object.values(orders).map((o) => ({ id: o.id, total: o.total, ref: o.reference_id, redirect: o.redirect, email: o.request.pre_populated_data?.buyer_email, tipping: o.request.checkout_options.allow_tipping })) });
  // The customer-facing "Square checkout page" (for the browser test)
  if (req.method === 'GET' && (m = u.pathname.match(/^\/checkout\/(.+)$/))) {
    const o = orders[m[1]];
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<h1>FAKE SQUARE CHECKOUT</h1><p>${o.line_items[0].name} — $${(o.total / 100).toFixed(2)}</p>
<button id="pay" onclick="fetch('/test/pay/${o.id}',{method:'POST'}).then(r=>r.json()).then(d=>location.href=d.redirect)">Pay</button>`);
  }
  send(res, 404, { errors: [{ code: 'NOT_FOUND', detail: u.pathname }] });
}).listen(4100, () => console.log('fake square on 4100'));
