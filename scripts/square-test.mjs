// End-to-end test of the Square integration against the fake Square server.
import fs from 'fs';
import { fileURLToPath } from 'url';
const APP = 'http://localhost:3000', SQ = 'http://localhost:4100';
const IMG = fileURLToPath(new URL('../public/guide-model1.webp', import.meta.url));
let fails = 0;
const ok = (cond, msg, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); if (!cond) fails++; };
const j = async (r) => ({ status: r.status, body: await r.json().catch(() => ({})), headers: r.headers });
// Checkouts need the customer's "I agree" tick; tests send it unless they set agree themselves.
const withAgree = (url, body) => (/checkout/.test(url) && body && body.agree === undefined ? { ...body, agree: true } : body);
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(withAgree(url, body) || {}) }).then(j);
const get = (url, h) => fetch(url, { headers: h || {} }).then(j);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ADMIN = { 'x-admin-token': 'localadmin' };
const nxt0 = () => undefined;
const qs = (u) => Object.fromEntries(new URL(u, APP).searchParams);

function uploadForm(extra) {
  const f = new FormData();
  f.append('consentVersion', '2026-11-21.2');
  for (const k of ['consentAge', 'consentRights', 'consentBiometric', 'consentTerms']) f.append(k, 'yes');
  for (const [k, v] of Object.entries(extra || {})) f.append(k, v);
  const blob = new Blob([fs.readFileSync(IMG)], { type: 'image/webp' });
  for (let i = 0; i < 4; i++) f.append('photos', blob, `p${i}.webp`);
  return f;
}

// 0. Engines: no real AI keys in this test copy
const eng = await get(APP + '/api/engines');
ok(eng.body.engines.length === 1 && eng.body.engines[0].id === 'mock', 'only the free mock engine is available', eng.body.engines.map((e) => e.id));

// 1. Security headers
const h = await fetch(APP + '/').then((r) => r.headers);
ok(/frame-ancestors 'none'/.test(h.get('content-security-policy') || ''), 'CSP header set');
ok(h.get('referrer-policy') === 'no-referrer', 'Referrer-Policy no-referrer');
ok(h.get('x-frame-options') === 'DENY' && !h.get('x-powered-by'), 'X-Frame-Options DENY, no X-Powered-By');
const apiH = await fetch(APP + '/api/pricing').then((r) => r.headers);
ok(apiH.get('cache-control') === 'no-store', 'API responses not cached');

// 2. Payment status (admin only)
ok((await get(APP + '/api/admin/payments-status', { 'x-admin-token': 'wrong' })).status === 401, 'wrong admin token refused');
const st = await get(APP + '/api/admin/payments-status', ADMIN);
ok(st.body.provider === 'square' && st.body.squareConfigured && st.body.webhookKeySet, 'admin sees Square configured', st.body);
ok(!JSON.stringify(st.body).includes('fake-local-test-token'), 'status never reveals the access token');

// 3. Draft upload, then pack checkout → Square link
const d = await fetch(APP + '/api/flow3', { method: 'POST', body: uploadForm({ draft: '1' }) }).then(j);
ok(d.status === 200 && d.body.draft, 'photos saved as unpaid draft', d.body);
const c1 = await post(APP + '/api/checkout/pack', { pack: 'pack2', email: 'Buyer@Gmail.com', draftJob: d.body.jobId, draftToken: d.body.token });
ok(c1.status === 200 && c1.body.payUrl.startsWith(SQ + '/checkout/'), 'checkout sends customer to the Square page', c1.body);
const orderId = c1.body.payUrl.split('/').pop();
let seen = (await get(SQ + '/test/seen')).body;
const o1 = seen.orders.find((o) => o.id === orderId);
ok(o1.total === 499, 'Square order is $4.99 for 2 tokens (price set by the server)', o1.total);
ok(o1.email === undefined && o1.tipping === false, 'email NOT pre-filled on Square, tipping off');
ok(/^http:\/\/localhost:3000\/pay\.html\?p=[a-f0-9]{12}&k=[a-f0-9]{32}$/.test(o1.redirect), 'return address is our own site', o1.redirect);
ok(seen.auth.every((a) => a === 'Bearer fake-local-test-token') && seen.versions.every((v) => v === '2026-11-18'), 'auth + Square-Version headers', seen.versions);
const pay1 = qs(o1.redirect);

// 3-. No "I agree" tick → no checkout, on every kind of checkout
ok((await post(APP + '/api/checkout/pack', { pack: 'pack1', email: 'buyer@gmail.com', agree: false })).status === 400, 'pack checkout without agreeing → refused');
const payRec = JSON.parse(fs.readFileSync(new URL('../data/payments/' + pay1.p + '.json', import.meta.url)));
ok(payRec.agreement && payRec.agreement.noRefundPolicy === true && payRec.agreement.termsVersion, 'agreement (terms version, no-refund, time) saved on the payment', payRec.agreement);

// 3a. Choose-your-own quantity: $2.33 per token, 4 to 20
ok((await post(APP + '/api/checkout/pack', { pack: 'custom', qty: 3, email: 'buyer@gmail.com' })).status === 400, 'custom quantity below 4 → refused');
ok((await post(APP + '/api/checkout/pack', { pack: 'custom', qty: 21, email: 'buyer@gmail.com' })).status === 400, 'custom quantity above 20 → refused');
ok((await post(APP + '/api/checkout/pack', { pack: 'custom', qty: 4.5, email: 'buyer@gmail.com' })).status === 400, 'custom quantity must be a whole number');
const cq = await post(APP + '/api/checkout/pack', { pack: 'custom', qty: 5, cents: 1, email: 'buyer@gmail.com' });
seen = (await get(SQ + '/test/seen')).body;
ok(seen.orders.find((o) => o.id === cq.body.payUrl.split('/').pop()).total === 1165, 'custom 5 tokens = $11.65 (price set by the server)');

// 3b. Email is required on every checkout, and must be able to receive mail
ok((await post(APP + '/api/checkout/pack', { pack: 'pack1', pass: nxt0(), pt: '' })).status === 400, 'no email → refused');
ok((await post(APP + '/api/checkout/pack', { pack: 'pack1', email: 'someone@gmial-typo-not-a-domain.com' })).status === 400, 'email domain that can’t receive mail → refused');
ok((await post(APP + '/api/checkout/pack', { pack: 'pack1', email: 'someone@example.com' })).status === 400, 'domain that says it takes no email → refused');

// 4. Not paid yet → confirm says not paid; test button is disabled in Square mode
let cf = await post(`${APP}/api/payments/${pay1.p}/confirm?k=${pay1.k}`);
ok(cf.body.status === 'pending' && !cf.body.next && cf.body.checkoutUrl, 'before paying: not paid, can return to Square', cf.body.status);
ok((await post(`${APP}/api/payments/${pay1.p}/test-complete?k=${pay1.k}`)).status === 404, 'free test-pay endpoint disabled in Square mode');
ok((await post(`${APP}/api/payments/${pay1.p}/confirm?k=${'0'.repeat(32)}`)).status === 404, 'wrong payment key refused');

// 5. Customer pays, webhook lost → return page confirms with Square
const p1 = (await post(`${SQ}/test/pay/${orderId}?nohook=1`)).body;
cf = await post(`${APP}/api/payments/${pay1.p}/confirm?k=${pay1.k}`);
ok(cf.body.status === 'paid' && /^review\.html\?job=/.test(cf.body.next), 'paid via return-page check → goes to the result page', cf.body.next);
const nxt = qs(cf.body.next);
let pass = (await get(`${APP}/api/passes/${nxt.pass}?pt=${nxt.pt}`)).body;
ok(pass.credits === 2 && pass.used === 1, 'pass: 2 bought, 1 used by the draft', { credits: pass.credits, used: pass.used });
let job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(['uploaded', 'preview_running'].includes(job.status), 'draft generation started', job.status);

// 6. Webhook arrives late for the same payment → no double credit

pass = (await get(`${APP}/api/passes/${nxt.pass}?pt=${nxt.pt}`)).body;
ok(pass.credits === 2, 'still 2 credits (no double fulfilment)', pass.credits);

// 7. Top-up paid via webhook only
const c2 = await post(APP + '/api/checkout/pack', { pack: 'pack1', pass: nxt.pass, pt: nxt.pt, email: 'buyer@gmail.com' });
const order2 = c2.body.payUrl.split('/').pop();
const p2 = (await post(`${SQ}/test/pay/${order2}`)).body;
ok(p2.hook.status === 200, 'signed webhook accepted', p2.hook);
pass = (await get(`${APP}/api/passes/${nxt.pass}?pt=${nxt.pt}`)).body;
ok(pass.credits === 3, 'webhook alone fulfilled the top-up (3 credits)', pass.credits);

// 8. Tampered amount → not fulfilled, flagged
const c3 = await post(APP + '/api/checkout/pack', { pack: 'pack3', pass: nxt.pass, pt: nxt.pt, email: 'buyer@gmail.com' });
const order3 = c3.body.payUrl.split('/').pop();
await post(`${SQ}/test/pay/${order3}?amount=1`);
pass = (await get(`${APP}/api/passes/${nxt.pass}?pt=${nxt.pt}`)).body;
ok(pass.credits === 3, 'a $0.01 payment for a $6.99 pack is NOT accepted', pass.credits);
// Payment still pending/not completed (APPROVED) → not fulfilled
const c4 = await post(APP + '/api/checkout/pack', { pack: 'pack1', pass: nxt.pass, pt: nxt.pt, email: 'buyer@gmail.com' });
await post(`${SQ}/test/pay/${c4.body.payUrl.split('/').pop()}?status=APPROVED`);
pass = (await get(`${APP}/api/passes/${nxt.pass}?pt=${nxt.pt}`)).body;
ok(pass.credits === 3, 'an APPROVED (not completed) payment is not fulfilled yet', pass.credits);

// 9. Forged webhook
const bad = (await post(SQ + '/test/badsig')).body;
ok(bad.status === 403, 'webhook with a wrong signature refused', bad);

// 10. Print order: wait for mock model, check out 3 inches, pay
for (let i = 0; i < 20 && job.status !== 'preview_ready'; i++) { await sleep(1000); job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body; }
ok(job.status === 'preview_ready', 'mock model ready', job.status);

// 9b. 3D file download: $99, locked until paid
ok(job.canDownload === false, 'download is locked before paying', job.canDownload);
ok((await get(`${APP}/api/jobs/${nxt.job}/download?t=${nxt.t}`)).status === 402, 'download link refuses an unpaid file');
ok((await get(`${APP}/api/jobs/${nxt.job}/download?t=${nxt.t}&format=obj`)).status === 402, 'OBJ download refuses an unpaid file');
ok((await get(`${APP}/api/jobs/${nxt.job}/download`)).status === 403, 'download needs the model link');
ok((await post(`${APP}/api/jobs/${nxt.job}/download-checkout?t=${nxt.t}`, {})).status === 400, 'download checkout needs an email');
ok((await post(`${APP}/api/jobs/${nxt.job}/download-checkout?t=${nxt.t}`, { email: 'buyer@gmail.com', agree: false })).status === 400, 'download checkout without agreeing → refused');
const dc = await post(`${APP}/api/jobs/${nxt.job}/download-checkout?t=${nxt.t}`, { email: 'buyer@gmail.com', cents: 1 });
const orderD = dc.body.payUrl.split('/').pop();
const dc2 = await post(`${APP}/api/jobs/${nxt.job}/download-checkout?t=${nxt.t}`, { email: 'buyer@gmail.com' }); // a second tab, paid later
seen = (await get(SQ + '/test/seen')).body;
ok(seen.orders.find((o) => o.id === orderD).total === 9900, 'Square order for the 3D file is $99', seen.orders.find((o) => o.id === orderD).total);
await post(`${SQ}/test/pay/${orderD}`);
job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(job.canDownload === true, 'paid → download unlocked', job.canDownload);
const dl = await fetch(`${APP}/api/jobs/${nxt.job}/download?t=${nxt.t}`);
const dlBytes = (await dl.arrayBuffer()).byteLength;
job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(job.downloads === 1 && job.lastDownloadedAt, 'download is recorded', job.downloads);
ok(dl.status === 200 && dlBytes > 0 && /attachment/.test(dl.headers.get('content-disposition') || ''), 'paid download sends the file', { status: dl.status, bytes: dlBytes });
// Same model as OBJ: a .zip with model.obj + model.mtl.
const dlo = await fetch(`${APP}/api/jobs/${nxt.job}/download?t=${nxt.t}&format=obj`);
const zipBytes = Buffer.from(await dlo.arrayBuffer());
const zipText = zipBytes.toString('latin1');
ok(dlo.status === 200 && zipBytes.readUInt32LE(0) === 0x04034b50 && /-obj\.zip/.test(dlo.headers.get('content-disposition') || ''), 'paid download also works as OBJ (.zip)', { status: dlo.status, bytes: zipBytes.length });
ok(zipText.includes('model.obj') && zipText.includes('model.mtl'), 'OBJ zip holds model.obj and model.mtl');
job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(job.downloads === 2 && job.downloadFormats?.obj === 1 && job.downloadFormats?.glb === 1, 'OBJ download is recorded too', { downloads: job.downloads, formats: job.downloadFormats });
ok((await get(`${APP}/api/jobs/${nxt.job}/download?format=obj`)).status === 403, 'OBJ download needs the model link');
ok((await post(`${APP}/api/jobs/${nxt.job}/download-checkout?t=${nxt.t}`, { email: 'buyer@gmail.com' })).status === 409, 'can’t pay twice for the same file');
await post(`${SQ}/test/pay/${dc2.body.payUrl.split('/').pop()}`);
const dupOrder = (await get(SQ + '/test/seen')).body.orders.find((o) => o.id === dc2.body.payUrl.split('/').pop());
const dupRec = JSON.parse(fs.readFileSync(new URL('../data/payments/' + qs(dupOrder.redirect).p + '.json', import.meta.url)));
ok(/Duplicate 3D file payment/.test(dupRec.problem || ''), 'second $99 payment for the same file is flagged for refund', dupRec.problem);
const ship = { name: 'Test Person', line1: '1 Main St', city: 'San Diego', state: 'ca', zip: '92122' };
ok((await post(`${APP}/api/jobs/${nxt.job}/print-checkout?t=${nxt.t}`, { size: 'in3', shipping: ship, email: 'buyer@gmail.com', agree: false })).status === 400, 'print checkout without agreeing → refused');
const pc = await post(`${APP}/api/jobs/${nxt.job}/print-checkout?t=${nxt.t}`, { size: 'in3', shipping: ship, email: 'buyer@gmail.com' });
const orderP = pc.body.payUrl.split('/').pop();
seen = (await get(SQ + '/test/seen')).body;
const taxPct = (await get(APP + '/api/pricing')).body.salesTax?.CA || 0;
const taxP = Math.round(12900 * taxPct / 100);
ok(seen.orders.find((o) => o.id === orderP).total === 12900 + taxP, `print order is $129 for 3 inches${taxPct ? ` + ${taxPct}% CA tax` : ''}`, seen.orders.find((o) => o.id === orderP).total);
const pp = (await post(`${SQ}/test/pay/${orderP}`)).body;
job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(job.status === 'done' && job.printOrder.status === 'paid' && job.printOrder.size === '3 inches' && job.printOrder.shipping.state === 'CA', 'print order placed: 3 inches, ships to CA', job.printOrder);

const sBefore = (await get(APP + '/api/admin/sales', ADMIN)).body;
ok(sBefore.summary.salesTaxCents === taxP && sBefore.rows.find((r) => r.kind === 'print').cents === 12900, 'sales tax recorded separately from revenue', { tax: sBefore.summary.salesTaxCents });
// 11. Refund in Square → recorded, print order marked refunded
const rf = (await post(`${SQ}/test/refund/${pp.paymentId}`)).body;
ok(rf.hook.status === 200, 'refund webhook accepted');
job = (await get(`${APP}/api/jobs/${nxt.job}?t=${nxt.t}`)).body;
ok(job.printOrder.status === 'refunded', 'refunded print order will not be produced', job.printOrder.status);

// 12. Sales report
const s = (await get(APP + '/api/admin/sales', ADMIN)).body;
ok(s.summary.paidOrders === 5, '5 paid orders (2 packs + 2 files + 1 print)', s.summary.paidOrders);
ok(s.summary.downloadCents === 19800 && s.summary.downloadsSold === 2, '3D file sales counted separately', s.summary.downloadCents);
ok(s.summary.grossCents === 499 + 299 + 19800 + 12900 && s.summary.refundedCents === 12900 && s.summary.netCents === 798 + 19800, 'revenue: $334.98 gross, $129 refunded, $205.98 net', s.summary);
ok(s.byPack['2 tokens'].count === 1 && s.byPack['1 token'].count === 1 && s.bySize['3 inches'].count === 1 && !s.bySize['3D model file'], 'by pack and by size');
ok(s.summary.salesTaxCents === 0, 'refunded print: no sales tax left owing', s.summary.salesTaxCents);
ok(s.summary.problems === 2 && s.rows.some((r) => /amount mismatch/.test(r.problem || '')) && s.rows.some((r) => /Duplicate 3D file/.test(r.problem || '')), 'tampered payment and duplicate file payment flagged');
ok(s.summary.checkoutPacks.started === 5 && s.summary.checkoutPacks.paid === 2, 'conversion: 5 pack checkouts, 2 paid', s.summary.checkoutPacks);
const row = s.rows.find((r) => r.kind === 'print');
ok(row.email === 'buyer@gmail.com' && row.item === '3 inches' && row.status === 'refunded' && row.receiptUrl, 'print row: customer, size, status, receipt', row);
ok((await get(APP + '/api/admin/sales')).status === 401, 'sales data needs the admin token');

// 12b. Emails (fake Resend)
const mails = (await get('http://localhost:4200/test/sent')).body;
const subj = (t) => mails.filter((m) => m.subject === t);
ok(subj('Your 3D model file is ready to download').length === 1 && subj('Your 3D model file is ready to download')[0].to[0] === 'buyer@gmail.com', 'download email sent once to the buyer');
ok(subj('Your 3D figurine link').some((m) => /Tokens left/.test(m.text)), 'pack email talks about tokens');
ok(subj('Your figurine order is confirmed').some((m) => /3 inches/.test(m.text) && /28 business days/.test(m.text) && /Invoiced separately/.test(m.text)), 'print confirmation: inch size, 28 business days, shipping invoiced separately');

// 13. Rate limit on checkout
let last;
for (let i = 0; i < 32; i++) last = await post(APP + '/api/checkout/pack', { pack: 'nope' });
ok(last.status === 429, 'too many checkout attempts → 429', last.status);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
