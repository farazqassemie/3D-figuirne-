// Shared pricing box (generation packs) + remembering the customer's pass.
// openPackBox({ engine, subject, pass, pt }) shows the packs; picking one and
// continuing creates a checkout and sends the browser to the payment page.
(function () {
  const money = (c) => '$' + (c / 100).toFixed(2);

  // The pass link is the customer's key to their generations. Remember it in
  // this browser for convenience (the private link also works on any device).
  const KEY = 'figurinePass';
  window.savedPass = function () {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
  };
  window.rememberPass = function (pass, pt) {
    try { localStorage.setItem(KEY, JSON.stringify({ pass, pt })); } catch {}
  };
  window.passLink = function (pass, pt) {
    return location.origin + '/pass.html?pass=' + encodeURIComponent(pass) + '&pt=' + encodeURIComponent(pt);
  };

  const css = document.createElement('style');
  css.textContent = `
    .pk-back { position: fixed; inset: 0; background: rgba(15, 30, 27, .45); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 50; }
    .pk-box { background: #fff; border-radius: 18px; width: 100%; max-width: 420px; padding: 20px; max-height: 92vh; overflow: auto; }
    .pk-box h2 { margin: 0 0 4px; }
    .pk-opt { display: flex; align-items: center; gap: 12px; border: 1.5px solid #dde4e2; border-radius: 14px; padding: 12px 14px; margin: 8px 0; cursor: pointer; }
    .pk-opt input { accent-color: #0f766e; width: 17px; height: 17px; }
    .pk-opt:has(input:checked) { border: 2px solid #0f766e; background: #f0f8f6; padding: 11.5px 13.5px; }
    .pk-opt .pk-name { font-weight: 600; }
    .pk-opt .pk-note { display: block; font-size: 12.5px; color: #5d6e6a; }
    .pk-opt .pk-price { margin-left: auto; font-weight: 700; font-size: 17px; }
    .pk-box input[type=email] { width: 100%; padding: 12px; font-size: 16px; border: 1.5px solid #c8d2cf; border-radius: 12px; margin-top: 4px; }
    /* Busy button: a light band sweeps across while the dots pulse one by one. */
    .btn.pk-busy, .btn.pk-busy:disabled { opacity: 1; position: relative; overflow: hidden; cursor: progress; }
    .btn.pk-busy::after { content: ''; position: absolute; top: 0; bottom: 0; left: -45%; width: 45%;
      background: linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent); animation: pkSweep 1.3s ease-in-out infinite; }
    .pk-dots span { display: inline-block; opacity: .2; animation: pkDot 1.2s infinite; }
    .pk-dots span:nth-child(2) { animation-delay: .2s; }
    .pk-dots span:nth-child(3) { animation-delay: .4s; }
    @keyframes pkSweep { to { left: 100%; } }
    @keyframes pkDot { 0%, 100% { opacity: .2; } 40% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .btn.pk-busy::after { animation: none; } .pk-dots span { animation-duration: 2.4s; } }
    .pk-box .pk-x { float: right; background: none; border: none; font-size: 22px; line-height: 1; cursor: pointer; color: #5d6e6a; }
  `;
  document.head.appendChild(css);

  // prepare(): optional async step run when the customer clicks Continue, before
  // checkout (the upload page uses it to save the photos as an unpaid draft).
  // It returns extra fields for the checkout request.
  window.openPackBox = async function ({ engine, subject, pass, pt, prepare } = {}) {
    let pricing;
    try { pricing = await fetch('/api/pricing').then((r) => r.json()); } catch { alert('Network problem — please try again.'); return; }
    const back = document.createElement('div');
    back.className = 'pk-back';
    const topUp = !!(pass && pt);
    back.innerHTML =
      '<div class="pk-box" role="dialog" aria-modal="true" aria-labelledby="pkTitle">' +
      '<button class="pk-x" aria-label="Close">×</button>' +
      '<h2 id="pkTitle">' + (topUp ? 'Buy more 3D processing tokens' : 'Choose your 3D processing tokens') + '</h2>' +
      '<p class="muted">Each token makes one 3D model from your photos. Regenerating uses one token.</p>' +
      pricing.packs.map((p, i) =>
        '<label class="pk-opt"><input type="radio" name="pk" value="' + p.id + '"' + (i === 0 ? ' checked' : '') + '>' +
        '<span><span class="pk-name">' + p.label + '</span>' + (p.note ? '<span class="pk-note">' + p.note + '</span>' : '') + '</span>' +
        '<span class="pk-price">' + money(p.cents) + '</span></label>'
      ).join('') +
      (pricing.customPack
        ? '<label class="pk-opt"><input type="radio" name="pk" value="' + pricing.customPack.id + '">' +
          '<span><span class="pk-name">Choose your own quantity</span><span class="pk-note">' + money(pricing.customPack.centsEach) + ' per token, ' + pricing.customPack.min + ' to ' + pricing.customPack.max + '</span>' +
          '<input type="number" id="pkQty" min="' + pricing.customPack.min + '" max="' + pricing.customPack.max + '" value="' + pricing.customPack.min + '" inputmode="numeric" aria-label="Number of tokens" style="width:77px;margin-top:6px;padding:7px;font-size:17.6px;border:1.5px solid #c8d2cf;border-radius:9px"></span>' +
          '<span class="pk-price" id="pkQtyPrice">' + money(pricing.customPack.min * pricing.customPack.centsEach) + '</span></label>'
        : '') +
      '<label style="display:block;margin-top:12px;font-size:14px">Your email <span class="muted">' +
        (pricing.emailEnabled ? '(required: we’ll email you the private link to your digital 3D model)' : '(required. Bookmark your model page: it’s your private link)') + '</span>' +
        '<input type="email" id="pkEmail" autocomplete="email" required placeholder="you@example.com"></label>' +
      '<label class="pk-agree" style="display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:12px 0 4px;line-height:1.4"><input type="checkbox" id="pkAgree" style="width:18px;height:18px;flex:none;margin-top:1px;accent-color:#0f766e">' +
        '<span>I agree to the <a href="terms.html" target="_blank">Terms of Service</a> and <a href="privacy.html" target="_blank">Privacy Policy</a>, and I understand <b>all sales are final: tokens are not refundable, used or unused.</b></span></label>' +
      '<button class="btn" id="pkGo">🔒 Continue to secure payment</button>' +
      '<p class="muted" style="font-size:12px;text-align:center">Prices in USD. You’ll pay on Square’s secure page; we never see your card details.</p>' +
      '<div id="pkErr"></div></div>';
    document.body.appendChild(back);
    const close = () => back.remove();
    back.querySelector('.pk-x').onclick = close;
    back.addEventListener('click', (e) => { if (e.target === back) close(); });
    const cp = pricing.customPack;
    const qtyEl = back.querySelector('#pkQty');
    if (qtyEl) {
      const upd = () => {
        const n = Math.round(Number(qtyEl.value));
        back.querySelector('#pkQtyPrice').textContent = n >= cp.min && n <= cp.max ? money(n * cp.centsEach) : '—';
      };
      qtyEl.addEventListener('input', upd);
      qtyEl.addEventListener('focus', () => { back.querySelector('input[name=pk][value="' + cp.id + '"]').checked = true; });
    }
    back.querySelector('#pkGo').onclick = async (e) => {
      const btn = e.currentTarget;
      const body = { pack: back.querySelector('input[name=pk]:checked').value, engine, subject };
      if (cp && body.pack === cp.id) {
        const n = Number(qtyEl.value);
        if (!Number.isInteger(n) || n < cp.min || n > cp.max) {
          back.querySelector('#pkErr').innerHTML = '<div class="error">Please choose between ' + cp.min + ' and ' + cp.max + ' tokens.</div>';
          qtyEl.focus();
          return;
        }
        body.qty = n;
      }
      if (topUp) { body.pass = pass; body.pt = pt; }
      body.email = back.querySelector('#pkEmail').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email)) {
        back.querySelector('#pkErr').innerHTML = '<div class="error">Please enter your email address to continue.</div>';
        back.querySelector('#pkEmail').focus();
        return;
      }
      body.agree = back.querySelector('#pkAgree').checked;
      if (!body.agree) {
        back.querySelector('#pkErr').innerHTML = '<div class="error">Please check the box to agree to the Terms and the no-refund policy.</div>';
        back.querySelector('#pkAgree').focus();
        return;
      }
      btn.disabled = true;
      const busy = (text) => {
        btn.classList.add('pk-busy');
        btn.textContent = text;
        const dots = document.createElement('span');
        dots.className = 'pk-dots';
        dots.setAttribute('aria-hidden', 'true');
        for (let k = 0; k < 3; k++) { const d = document.createElement('span'); d.textContent = '.'; dots.appendChild(d); }
        btn.appendChild(dots);
      };
      try {
        if (prepare) {
          busy('Saving your photos');
          Object.assign(body, await prepare());
        }
        busy('Opening secure payment');
        const res = await fetch('/api/checkout/pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Something went wrong (' + res.status + ')');
        location.href = data.payUrl;
      } catch (err) {
        back.querySelector('#pkErr').innerHTML = '<div class="error">' + String(err.message).replace(/</g, '&lt;') + '</div>';
        btn.classList.remove('pk-busy');
        btn.textContent = '🔒 Continue to secure payment';
        btn.disabled = false;
      }
    };
  };
})();
