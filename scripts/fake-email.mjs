// Fake Resend API for local tests only (port 4200). Records every email the app
// sends; GET /test/sent lists them. Honours Idempotency-Key like Resend.
import http from 'http';

const sent = [];
const keys = new Set();
http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'POST' && req.url === '/emails') {
    if (req.headers.authorization !== 'Bearer re_fake_local') return send(401, { name: 'validation_error', message: 'bad key' });
    const key = req.headers['idempotency-key'];
    if (key && keys.has(key)) return send(200, { id: 'dup' });
    if (key) keys.add(key);
    const b = JSON.parse(raw);
    sent.push({ to: b.to, from: b.from, reply_to: b.reply_to, subject: b.subject, html: b.html, text: b.text });
    return send(200, { id: 'em_' + sent.length });
  }
  if (req.method === 'GET' && req.url === '/test/sent') return send(200, sent);
  send(404, {});
}).listen(4200, () => console.log('fake email on 4200'));
