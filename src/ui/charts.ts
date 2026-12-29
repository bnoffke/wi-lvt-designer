// Line chart of change by phase, stacked "who pays" columns, and home-value quintiles.
import type { Agg } from '../model/agg';
import { phaseName, type Ctx } from '../state';
import { $, css, el, key, sv, table } from './dom';
import { dusd, exText, k$, pct, ratioText, share, usd } from './format';
import { shownProperty } from './sections';
import { keyTip, type TipRow } from './tip';

interface Series { name: string; agg: Agg; color: string; width?: number }

/** The property lens's parcel leads in ink, and the median-value home steps back to grey. */
function series(ctx: Ctx): Series[] {
  const out: Series[] = [];
  const sp = shownProperty(ctx);
  if (sp) out.push({ name: 'This property', agg: sp.agg, color: '--ink', width: 3 });
  if (ctx.model.homes.n) out.push({ name: 'Median-value home', agg: ctx.model.typical, color: sp ? '--ink-3' : '--ink' });
  const rent = ctx.lenses.find((l) => l.key === 'rent');
  if (rent) out.push({ name: 'Rental homes', agg: rent.agg, color: '--t-rent' });
  const own = ctx.lenses.find((l) => l.key === 'ownmid');
  if (own) out.push({ name: own.name, agg: own.agg, color: '--t-own' });
  for (const g of ctx.groups) if (g.style.line) out.push({ name: g.name, agg: g.agg, color: g.style.color });
  return out;
}

const longName = (ctx: Ctx, i: number) => {
  const [d, e] = ctx.S.path[i]!;
  return i === 0 ? 'Today' : `${phaseName(i)}: ${ratioText(d)}${d > 0.995 ? '' : `, ${exText(e)} exemption`}`;
};

function phaseHits(
  ctx: Ctx, s: SVGElement, hostId: string, n: number, X: (i: number) => number, band: number,
  m: { t: number }, h: number, rows: (i: number) => TipRow[],
) {
  for (let i = 0; i <= n; i++) {
    const r = sv('rect', {
      x: X(i) - band / 2, y: m.t, width: band, height: h, fill: 'transparent', tabindex: 0, role: 'button',
      style: 'cursor:pointer;outline-offset:-2px', 'data-hit': i,
      'aria-label': `${phaseName(i)}. ` + rows(i).map((x) => `${x[1]} ${x[0]}`).join(', '),
    });
    keyTip(r, longName(ctx, i), () => rows(i));
    r.addEventListener('click', () => { ctx.stopPlay(); ctx.setPhase(i); });
    r.addEventListener('keydown', (ev) => {
      const k = (ev as KeyboardEvent).key;
      if (k === 'Enter' || k === ' ') {
        ev.preventDefault();
        ctx.setPhase(i);
        (document.querySelector(`#${hostId} [data-hit="${i}"]`) as SVGElement | null)?.focus();
      }
    });
    s.append(r);
  }
}

function xPhases(ctx: Ctx, s: SVGElement, X: (i: number) => number, y: number, n: number, W: number) {
  const step = n > 10 ? 3 : n > 5 && W < 380 ? 2 : 1;
  for (let i = 0; i <= n; i += step) {
    s.append(sv('text', { x: X(i), y, 'text-anchor': 'middle', class: i === ctx.S.phase ? 'strong' : '' }, i === 0 ? 'Today' : `P${i}`));
  }
}

export function drawLines(ctx: Ctx): void {
  const { S, model } = ctx;
  const SERIES = series(ctx);
  // On a phone the end labels would take 40% of the width: the legend carries the values instead.
  const host = $('lines'), W = host.clientWidth, small = W < 560, n = S.path.length - 1;
  const m = { l: 44, r: small ? 14 : 128, t: 12, b: 28 }, w = W - m.l - m.r, h = small ? 240 : 300;
  const vals = SERIES.map((x) => S.path.map(([d, e]) => model.change(x.agg, d, e)));
  const all = vals.flat();
  const lo = Math.min(-0.6, Math.floor(Math.min(...all) * 5) / 5), hi = Math.max(0.4, Math.ceil(Math.max(...all) * 5) / 5);
  const X = (i: number) => m.l + (n ? i / n : 0.5) * w, Y = (v: number) => m.t + ((hi - v) / (hi - lo)) * h;
  const s = sv('svg', { width: W, height: m.t + h + m.b, role: 'group', 'aria-label': 'Line chart of tax change by phase' });
  for (let k = Math.round(lo * 5); k <= Math.round(hi * 5); k++) {
    const v = k / 5;
    s.append(
      sv('line', { x1: m.l, x2: m.l + w, y1: Y(v), y2: Y(v), stroke: css(k === 0 ? '--axis' : '--grid') }),
      sv('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'num' }, pct(v)),
    );
  }
  s.append(sv('line', { x1: X(S.phase), x2: X(S.phase), y1: m.t, y2: m.t + h, stroke: css('--axis') }));
  if (!n) s.append(sv('text', { x: m.l + w / 2, y: m.t + 24, 'text-anchor': 'middle' }, 'Add a phase on the grid to see the change'));
  // end labels, nudged apart
  const ends = SERIES.map((x, i) => ({ name: x.name, i, y: Y(vals[i]![n]!) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) ends[k]!.y = Math.max(ends[k]!.y, ends[k - 1]!.y + 14);
  SERIES.forEach((x, i) => {
    const c = css(x.color);
    s.append(sv('path', { d: vals[i]!.map((v, k) => `${k ? 'L' : 'M'}${X(k)},${Y(v)}`).join(''), fill: 'none', stroke: c, 'stroke-width': x.width ?? 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    s.append(sv('circle', { cx: X(S.phase), cy: Y(vals[i]![S.phase]!), r: 5, fill: c, stroke: css('--surface'), 'stroke-width': 2 }));
  });
  if (!small) ends.forEach((o) => s.append(sv('text', { x: X(n) + 10, y: o.y + 4 }, `${o.name.replace('Median-value', 'Median').replace('Median-income homeowners', 'Median owners')} ${pct(vals[o.i]![n]!)}`)));
  xPhases(ctx, s, X, m.t + h + 20, n, W);
  phaseHits(ctx, s, 'lines', n, X, n ? w / n : w, m, h, (i) => SERIES.map((x, k) => [pct(vals[k]![i]!, 1), x.name, css(x.color)] as TipRow));
  host.replaceChildren(s);
  const sp = shownProperty(ctx);
  const at = small && n ? [el('span', { class: 'at' }, `${phaseName(S.phase)}:`)] : [];
  $('lines-legend').replaceChildren(...at, ...SERIES.map((x, i) => el('span', {}, key(`var(${x.color})`, true),
    (x.name === 'This property' && sp && !small ? `This property (${sp.p.addr})` : x.name) + (at.length ? ` ${pct(vals[i]![S.phase]!) || '0%'}` : ''))));
  const cols: Array<[string, Agg]> = [...(sp ? [['This property', sp.agg] as [string, Agg]] : []), ...(model.homes.n ? [['Median-value home', model.typical] as [string, Agg]] : []), ...ctx.lenses.filter((l) => ['rent', 'ownmid', 'rentmid'].includes(l.key)).map((l) => [l.key === 'rent' ? 'Rental homes' : l.name, l.agg] as [string, Agg]), ...ctx.groups.map((g) => [g.name, g.agg] as [string, Agg])];
  table('lines-table', ['Phase', 'Ratio', 'Exemption', ...cols.map((c) => c[0])],
    S.path.map(([d, e], i) => [i ? String(i) : 'Today', ratioText(d), exText(e), ...cols.map((c) => pct(model.change(c[1], d, e), 1))]),
    { cls: (i) => (i === S.phase ? 'sel' : '') });
}

export function drawPays(ctx: Ctx): void {
  const { S, model } = ctx;
  const stack = [...ctx.groups].sort((a, b) => a.style.stack - b.style.stack);
  const host = $('pays'), W = host.clientWidth, small = W < 560, n = S.path.length - 1;
  const m = { l: 44, r: small ? 14 : 128, t: 12, b: 28 }, w = W - m.l - m.r, h = small ? 240 : 300;
  const band = w / (n + 1), bw = Math.min(24, band * 0.7);
  const X = (i: number) => m.l + (i + 0.5) * band, Y = (v: number) => m.t + (1 - v) * h;
  const sh = S.path.map(([d, e]) => new Map(stack.map((g) => [g.key, model.tax(g.agg, d, e) / model.levy])));
  const s = sv('svg', { width: W, height: m.t + h + m.b, role: 'group', 'aria-label': 'Stacked columns of levy share by property class' });
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => s.append(
    sv('line', { x1: m.l, x2: m.l + w, y1: Y(v), y2: Y(v), stroke: css(v ? '--grid' : '--axis') }),
    sv('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'num' }, v * 100 + '%'),
  ));
  let lastLab = Infinity;
  for (let i = 0; i <= n; i++) {
    let acc = 0;
    if (i === S.phase) s.append(sv('rect', { x: X(i) - bw / 2 - 4, y: m.t - 4, width: bw + 8, height: h + 8, rx: 4, fill: css('--grid') }));
    for (const g of stack) {
      const v = sh[i]!.get(g.key)!, y1 = Y(acc + v), y0 = Y(acc);
      s.append(sv('rect', { x: X(i) - bw / 2, y: y1 + 1, width: bw, height: Math.max(0, y0 - y1 - 2), fill: css(g.style.color) }));
      if (i === n && !small) {
        lastLab = Math.min((y0 + y1) / 2 + 4, lastLab - 14);
        s.append(sv('text', { x: X(n) + bw / 2 + 10, y: lastLab }, `${g.name.replace(' homes', '')} ${Math.round(v * 100)}%`));
      }
      acc += v;
    }
  }
  xPhases(ctx, s, X, m.t + h + 20, n, W);
  phaseHits(ctx, s, 'pays', n, X, band, m, h, (i) => [...stack].reverse().map((g) => [share(sh[i]!.get(g.key)!), g.name, css(g.style.color)] as TipRow));
  host.replaceChildren(s);
  $('pays-legend').replaceChildren(...(small ? [el('span', { class: 'at' }, `${phaseName(S.phase)}:`)] : []),
    ...[...stack].reverse().map((g) => el('span', {}, key(`var(${g.style.color})`), g.name + (small ? ` ${Math.round(sh[S.phase]!.get(g.key)! * 100)}%` : ''))));
  table('pays-table', ['Phase', ...ctx.groups.map((g) => g.name)],
    sh.map((r, i) => [i ? String(i) : 'Today', ...ctx.groups.map((g) => share(r.get(g.key)!))]),
    { cls: (i) => (i === S.phase ? 'sel' : '') });
}

const QN = ['Lowest fifth', 'Second', 'Middle', 'Fourth', 'Highest fifth'];
const rangeText = (lo: number, hi: number, i: number) => (i === 0 ? `under ${k$(hi)}` : i === 4 ? `over ${k$(lo)}` : `${k$(lo)} to ${k$(hi)}`);

export function drawQuint(ctx: Ctx): void {
  const { S, model } = ctx;
  const [d, e] = S.path[S.phase]!, host = $('quint'), W = host.clientWidth, small = W < 560;
  $('h-quint').textContent = `Homes by value: ${S.phase === 0 ? 'today' : 'phase ' + S.phase} compared with today`;
  const homeNames = ctx.groups.filter((g) => g.style.home).map((g) => g.name.toLowerCase());
  $('quint-sub').textContent = `${homeNames.join(', ').replace(/^./, (c) => c.toUpperCase())} ranked by ${ctx.data.year} value and split into five equal groups. Higher effective rates on higher-value homes are progressive.`;
  const q = model.quintiles.map((x) => ({
    ...x, c: model.change(x.agg, d, e), t0: model.tax(x.agg, 0, 0) / x.agg.n, t1: model.tax(x.agg, d, e) / x.agg.n, v: x.agg.value / x.agg.n,
  }));
  // A home picked as the grid's property is marked on its fifth's row.
  const sp = shownProperty(ctx);
  const mine = sp && ctx.groups[ctx.data.group[sp.p.k]!]?.style.home ? (() => {
    const v = sp.agg.value, i = Math.max(0, q.findIndex((x, k) => k === 4 || v <= x.hi));
    return { i, c: model.change(sp.agg, d, e), t0: model.tax(sp.agg, 0, 0), t1: model.tax(sp.agg, d, e) };
  })() : null;
  const R = Math.max(0.4, Math.ceil(Math.max(...q.map((x) => Math.abs(x.c)), Math.abs(mine?.c ?? 0)) * 10) / 10);
  const m = { l: small ? 104 : 190, r: 20, t: 8, b: 28 }, w = W - m.l - m.r, rowH = 40, h = rowH * 5;
  const X = (v: number) => m.l + ((v + R) / (2 * R)) * w;
  const s = sv('svg', { width: W, height: m.t + h + m.b, role: 'group', 'aria-label': 'Bars of tax change by home value quintile' });
  for (let k = -Math.round(R * 5); k <= Math.round(R * 5); k++) {
    const v = k / 5;
    if (Math.abs(v) > R + 1e-9) continue;
    s.append(
      sv('line', { x1: X(v), x2: X(v), y1: m.t, y2: m.t + h, stroke: css(k === 0 ? '--axis' : '--grid') }),
      sv('text', { x: X(v), y: m.t + h + 18, 'text-anchor': 'middle', class: 'num' }, pct(v)),
    );
  }
  q.forEach((x, i) => {
    const cy = m.t + i * rowH + rowH / 2, x0 = X(0), x1 = X(x.c), up = x.c >= 0, len = Math.abs(x1 - x0), r = Math.min(4, len);
    s.append(sv('text', { class: 'strong', x: m.l - 12, y: small ? cy + 4 : cy - 2, 'text-anchor': 'end' }, QN[i]!));
    if (!small) s.append(sv('text', { x: m.l - 12, y: cy + 13, 'text-anchor': 'end' }, rangeText(x.lo, x.hi, i)));
    const b = cy - 10, f = cy + 10, dir = up ? 1 : -1;
    if (len > 0.5) {
      s.append(sv('path', { d: `M${x0},${b}H${x1 - dir * r}Q${x1},${b} ${x1},${b + r}V${f - r}Q${x1},${f} ${x1 - dir * r},${f}H${x0}Z`, fill: css(up ? '--pos' : '--neg') }));
    }
    const lab = small ? pct(x.c, 1) : `${pct(x.c, 1)} (${dusd(x.t1 - x.t0)})`, need = lab.length * 7 + 10;
    const room = up ? m.l + w - x1 : x1 - m.l, inside = room < need;
    s.append(sv('text', {
      class: 'strong', x: x1 + (inside ? -dir * 8 : dir * 8), y: cy + 4, 'text-anchor': up !== inside ? 'start' : 'end',
      style: inside ? 'fill:#fff' : '',
    }, lab));
    const here = mine?.i === i;
    if (here) {
      s.append(sv('circle', { cx: X(mine!.c), cy, r: 6, fill: css('--ink'), stroke: css('--surface'), 'stroke-width': 2.5, 'pointer-events': 'none' }));
    }
    const hit = sv('rect', { x: 0, y: m.t + i * rowH, width: W, height: rowH, fill: 'transparent', tabindex: 0, style: 'outline-offset:-2px', 'aria-label': `${QN[i]}: ${pct(x.c, 1)}${here ? `; this property ${pct(mine!.c, 1)}` : ''}` });
    keyTip(hit, `${QN[i]} · ${rangeText(x.lo, x.hi, i)}`, () => [
      [pct(x.c, 1), 'change in average bill'], [usd(x.t1), `average bill, was ${usd(x.t0)}`], [share(x.condoShare), 'are condos'],
      ...(here ? [[pct(mine!.c, 1), `this property (●), ${usd(mine!.t1)} a year`, css('--ink')] as TipRow] : []),
    ]);
    s.append(hit);
  });
  host.replaceChildren(s);
  const eff0 = (x: (typeof q)[number]) => x.t0 / x.v, eff = (x: (typeof q)[number]) => x.t1 / x.v, pc = (v: number) => (v * 100).toFixed(2) + '%';
  $('quint-read').textContent = S.phase === 0
    ? `Today every home pays the same effective rate, ${pc(eff0(q[0]!))} of value.`
    : `The lowest-value fifth pays ${pc(eff(q[0]!))} of value and the highest pays ${pc(eff(q[4]!))}. Today both pay ${pc(eff0(q[0]!))}.`;
  if (mine && sp) {
    $('quint-read').textContent += ` ${sp.p.addr} (●) is in the ${QN[mine.i]!.replace(' fifth', '').toLowerCase()} fifth`
      + (S.phase === 0 ? '.' : ` and pays ${pct(mine.c, 1)}, against ${pct(q[mine.i]!.c, 1)} for its fifth on average.`);
  }
  table('quint-table', ['Homes by value', 'Value range', 'Condos', 'Land share', 'Avg bill today', S.phase === 0 ? 'Avg bill' : `Avg bill, phase ${S.phase}`, 'Change', 'Effective rate'],
    q.map((x, i) => [QN[i]!, rangeText(x.lo, x.hi, i), Math.round(x.condoShare * 100) + '%', Math.round((x.agg.land / x.agg.value) * 100) + '%',
      usd(x.t0), usd(x.t1), `${dusd(x.t1 - x.t0) || '$0'} (${pct(x.c, 1)})`, pc(eff(x))]));
}
