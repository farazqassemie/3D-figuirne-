import { listPayments, listPasses, PACKS, PRINT_SIZES } from './commerce.js';
import { getJob } from './store.js';

// Sales report for the owner's dashboard (/sales.html): one row per checkout
// (what, which size/pack, which model option, price, customer, status) plus
// totals that answer business questions: what sells, at what size, how many
// people who open checkout actually pay, repeat buyers, where prints ship.

const OPTION = {
  'model1:figurine': 'Model 1 · Figurine',
  'model2:figurine': 'Model 2 · Figurine v2.1',
  'model2:figurine-v3': 'Model 2 · Figurine v3.0',
  'model2:portrait': 'Model 2 · Portrait',
};
const optionName = (engine, subject) =>
  engine ? OPTION[`${engine}:${subject || 'figurine'}`] || `${engine} ${subject || ''}`.trim() : null;

function inRange(iso, from, to) {
  const d = (iso || '').slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function salesReport({ from, to, includeTest = false } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  from = day.test(from || '') ? from : null;
  to = day.test(to || '') ? to : null;

  const passEmail = Object.fromEntries(listPasses().map((p) => [p.id, p.email]));
  const rows = listPayments()
    .filter((p) => inRange(p.paidAt || p.createdAt, from, to))
    // Test-mode purchases are fake money: left out unless asked for.
    .filter((p) => includeTest || p.provider !== 'test')
    .map((p) => {
      const job = p.kind === 'print' ? getJob(p.jobId) : null;
      const pack = PACKS.find((x) => x.id === p.packId);
      const size = PRINT_SIZES.find((x) => x.id === p.sizeId);
      const ship = p.shipping || (job?.printOrder?.paymentId === p.id ? job.printOrder.shipping : null) || null;
      // Refunds include any sales tax; only the part that was our price counts
      // against revenue (tax collected isn't revenue).
      const tax = p.status === 'paid' ? p.taxCents || 0 : 0;
      const refunded = Math.round(((p.refundedCents || 0) * p.cents) / (p.cents + tax));
      const taxRefunded = (p.refundedCents || 0) - refunded;
      return {
        id: p.id,
        date: p.paidAt || p.createdAt,
        status: p.refundStatus || (p.status === 'paid' ? 'paid' : 'not paid'),
        problem: p.problem || null,
        kind: p.kind,
        product: p.kind === 'pack' ? 'Token pack' : p.kind === 'download' ? '3D file download' : '3D print',
        item: p.kind === 'pack' ? pack?.label || `${p.generations} tokens` : p.kind === 'download' ? '3D model file' : p.sizeLabel || size?.label || p.sizeId,
        itemId: p.kind === 'pack' ? p.packId : p.kind === 'download' ? 'download' : p.sizeId,
        option: p.kind === 'pack' ? optionName(p.next?.engine, p.next?.subject) : optionName(p.engine || job?.engine, p.subject || job?.subject),
        cents: p.cents,
        refundedCents: refunded,
        netCents: p.status === 'paid' ? p.cents - refunded : 0,
        taxCents: tax - taxRefunded,
        email: p.email || passEmail[p.passId] || (job?.passId ? passEmail[job.passId] : null) || null,
        test: p.provider === 'test',
        shipTo: ship ? [ship.name, ship.line1, ship.line2, `${ship.city}, ${ship.state} ${ship.zip}`, ship.phone].filter(Boolean).join(', ') : null,
        state: ship?.state || null,
        provider: p.provider,
        squarePaymentId: p.square?.paymentId || null,
        receiptUrl: p.square?.receiptUrl || null,
        jobId: p.jobId || p.next?.draftJobId || null,
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const paid = rows.filter((r) => r.status !== 'not paid');
  const sum = (list, f) => list.reduce((t, r) => t + f(r), 0);
  const group = (list, keyFn) => {
    const out = {};
    for (const r of list) {
      const k = keyFn(r) || 'Unknown';
      out[k] ||= { count: 0, cents: 0 };
      out[k].count += 1;
      out[k].cents += r.netCents;
    }
    return out;
  };

  const byPack = {};
  for (const p of PACKS) byPack[p.label] = { count: 0, cents: 0, price: p.cents };
  const bySize = {};
  for (const z of PRINT_SIZES) bySize[z.label] = { count: 0, cents: 0, price: z.cents };
  for (const r of paid) {
    const bucket = r.kind === 'pack' ? byPack : r.kind === 'print' ? bySize : null;
    if (!bucket) continue;
    bucket[r.item] ||= { count: 0, cents: 0 };
    bucket[r.item].count += 1;
    bucket[r.item].cents += r.netCents;
  }

  const conversion = (kind) => {
    const started = rows.filter((r) => r.kind === kind).length;
    const done = paid.filter((r) => r.kind === kind).length;
    return { started, paid: done, rate: started ? done / started : null };
  };

  const customers = {};
  for (const r of paid) if (r.email) customers[r.email] = (customers[r.email] || 0) + 1;

  const daily = {};
  for (const r of paid) {
    const d = String(r.date).slice(0, 10);
    daily[d] ||= { packs: 0, prints: 0, downloads: 0 };
    daily[d][r.kind === 'pack' ? 'packs' : r.kind === 'download' ? 'downloads' : 'prints'] += r.netCents;
  }

  // Generations bought (from the paid packs shown) vs used by those customers.
  const shownPacks = listPayments().filter((p) => p.kind === 'pack' && p.status === 'paid' && rows.some((r) => r.id === p.id));
  const shownPassIds = new Set(shownPacks.map((p) => p.passId));
  const gens = {
    bought: sum(shownPacks, (p) => p.generations || 0),
    used: sum(listPasses().filter((p) => shownPassIds.has(p.id)), (p) => p.used),
  };

  const gross = sum(paid, (r) => r.cents);
  const refunds = sum(paid, (r) => r.refundedCents);
  return {
    range: { from, to, includeTest: !!includeTest },
    summary: {
      grossCents: gross,
      refundedCents: refunds,
      netCents: gross - refunds,
      salesTaxCents: sum(paid, (r) => r.taxCents || 0),
      packCents: sum(paid.filter((r) => r.kind === 'pack'), (r) => r.netCents),
      printCents: sum(paid.filter((r) => r.kind === 'print'), (r) => r.netCents),
      downloadCents: sum(paid.filter((r) => r.kind === 'download'), (r) => r.netCents),
      downloadsSold: paid.filter((r) => r.kind === 'download').length,
      paidOrders: paid.length,
      averageOrderCents: paid.length ? Math.round(gross / paid.length) : 0,
      customers: Object.keys(customers).length,
      repeatCustomers: Object.values(customers).filter((n) => n > 1).length,
      checkoutPacks: conversion('pack'),
      checkoutPrints: conversion('print'),
      generations: gens,
      problems: rows.filter((r) => r.problem).length,
    },
    byPack,
    bySize,
    byOption: group(paid, (r) => r.option),
    byState: group(paid.filter((r) => r.kind === 'print'), (r) => r.state),
    daily: Object.entries(daily).sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v })),
    rows,
  };
}
