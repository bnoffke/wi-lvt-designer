// "Adding homes": how one parcel's yearly bill compares with today's as it adds
// units on the same lot (an ADU, a duplex or fourplex conversion), that is,
// as building value is added, at the selected phase, with the same ratio at no
// exemption for comparison. Shows where the bill drops below today's and where
// the building grows past the exemption.
import { added, billsAt, type Added } from '../model/added';
import { phaseName, type Ctx } from '../state';
import { $, css, el, key, sv, table } from './dom';
import { dusd, exText, k$, ratioText, usd } from './format';
import { shownProperty } from './sections';
import { hideTip, showTip, type TipRow } from './tip';

const STEP = 10_000;

/** 1, 2, 2.5 or 5 × 10^k at or above v. */
function niceCeil(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Evenly spaced round ticks covering [lo, hi]. */
function ticks(lo: number, hi: number, n: number): number[] {
  const step = niceCeil((hi - lo) / n || 1), out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const plus$ = (v: number) => '+' + (v < 1000 ? '$' + Math.round(v) : k$(v));
/** Dollars a year per added $10k, as "$123". */
const per = (slope: number) => usd(Math.abs(slope * STEP));

/** The parcel the chart follows: the property lens's, else the median-value home's average parcel. */
function subject(ctx: Ctx) {
  const sp = shownProperty(ctx);
  if (sp) return { name: sp.p.addr, short: sp.p.addr, land: sp.p.land, impr: sp.p.impr, prop: true };
  const t = ctx.model.typical;
  return { name: 'the median-value home', short: 'Median-value home', land: t.land / t.n, impr: t.improvements / t.n, prop: false };
}

export function drawAdded(ctx: Ctx): void {
  const { S, model } = ctx;
  const [d, e] = S.path[S.phase]!, who = subject(ctx), today = S.phase === 0;
  const r0 = model.rate(0, 0);
  const a = added(r0, model.rate(d, e), d, e, who.land, who.impr);
  const hasEx = e >= 500 && d < 0.995;
  const ref = hasEx ? added(r0, model.rate(d, 0), d, 0, who.land, who.impr) : null;

  $('h-added').textContent = `Adding homes on the lot: when does ${who.prop ? who.name : 'a median-value home'} start to save?`;
  $('added-sub').textContent = `Change in the yearly bill from today's one rate if ${who.name} (${k$(who.land)} land, ${k$(who.impr)} building) added homes on the same lot, such as a backyard ADU or a conversion to a duplex or fourplex, in ${today ? 'the selected phase' : phaseName(S.phase).toLowerCase()}. The x-axis is the assessed value those new homes add. The lot stays the same, and so do the rates: one property barely moves them.`
    + (who.prop ? '' : ' Pick "A specific property" in Grid shows to use one parcel.');

  const host = $('added'), W = host.clientWidth, small = W < 560;
  if (today) {
    host.replaceChildren(el('p', { class: 'empty' }, 'Today one rate taxes land and buildings alike, so an ADU or added units are taxed the same as now. Select a phase to compare.'));
    $('added-legend').replaceChildren();
    $('added-read').textContent = '';
    $('added-table').replaceChildren();
    return;
  }

  // Wide enough to show where the bill crosses today's and where the building passes the exemption.
  const marks = [a.start, a.end, a.kink, ref?.start ?? null].filter((v): v is number => v !== null && v > 0 && v < 5e6);
  const Amax = niceCeil(Math.min(5e6, Math.max(250_000, who.impr * 0.5, ...marks.map((v) => v * 1.25))));
  const N = 200, xs = Array.from({ length: N + 1 }, (_, i) => (i / N) * Amax);
  // Include the kink so the line bends exactly there.
  if (a.kink > 0 && a.kink < Amax) { xs.push(a.kink); xs.sort((p, q) => p - q); }
  const ys = xs.map((A) => billsAt(a, A).change), yr = ref ? xs.map((A) => billsAt(ref, A).change) : [];
  const all = [0, ...ys, ...yr];
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo || 100) * 0.08;
  lo -= pad; hi += pad;
  const yt = ticks(lo, hi, small ? 4 : 6);
  lo = Math.min(lo, yt[0]!); hi = Math.max(hi, yt[yt.length - 1]!);

  const m = { l: 64, r: small ? 14 : 150, t: 22, b: 40 }, w = W - m.l - m.r, h = small ? 240 : 300;
  const X = (A: number) => m.l + (A / Amax) * w, Y = (v: number) => m.t + ((hi - v) / (hi - lo)) * h;
  const s = sv('svg', { width: W, height: m.t + h + m.b, role: 'group', 'aria-label': `Line chart of the change in ${who.name}'s yearly bill as building value is added` });
  const clip = (id: string, y0: number, y1: number) => {
    const c = sv('clipPath', { id });
    c.append(sv('rect', { x: m.l, y: y0, width: w, height: Math.max(0, y1 - y0) }));
    return c;
  };
  const defs = sv('defs');
  defs.append(clip('added-up', m.t, Y(0)), clip('added-dn', Y(0), m.t + h));
  s.append(defs);

  for (const v of yt) {
    s.append(
      sv('line', { x1: m.l, x2: m.l + w, y1: Y(v), y2: Y(v), stroke: css(v === 0 ? '--axis' : '--grid') }),
      sv('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'num' }, v === 0 ? '$0' : dusd(v)),
    );
  }
  for (const A of ticks(0, Amax, small ? 4 : 5)) {
    s.append(sv('text', { x: X(A), y: m.t + h + 18, 'text-anchor': 'middle', class: 'num' }, plus$(A)));
  }
  s.append(sv('text', { x: m.l + w / 2, y: m.t + h + 36, 'text-anchor': 'middle' }, 'Value of new homes added (ADU, more units)'));
  s.append(sv('text', { x: m.l - 8, y: m.t - 8, 'text-anchor': 'end' }, 'a year'));

  // Pays more above zero, less below.
  const line = (v: number[]) => v.map((y, i) => `${i ? 'L' : 'M'}${X(xs[i]!)},${Y(y)}`).join('');
  const area = `${line(ys)}L${X(Amax)},${Y(0)}L${X(0)},${Y(0)}Z`;
  s.append(
    sv('path', { d: area, fill: css('--pos'), 'fill-opacity': 0.14, 'clip-path': 'url(#added-up)' }),
    sv('path', { d: area, fill: css('--neg'), 'fill-opacity': 0.18, 'clip-path': 'url(#added-dn)' }),
  );
  if (hi > 0) s.append(sv('text', { x: m.l + 8, y: m.t + 14 }, 'pays more than today'));
  if (lo < 0) s.append(sv('text', { x: m.l + 8, y: m.t + h - 8 }, 'pays less than today'));

  if (hasEx && a.kink > 0 && a.kink < Amax) {
    s.append(sv('line', { x1: X(a.kink), x2: X(a.kink), y1: m.t, y2: m.t + h, stroke: css('--ink-3'), 'stroke-dasharray': '2 4' }));
    const right = X(a.kink) < m.l + w * 0.6;
    s.append(sv('text', { x: X(a.kink) + (right ? 6 : -6), y: m.t + 44, 'text-anchor': right ? 'start' : 'end' }, `building reaches the ${exText(e)} exemption`));
  }
  if (ref) s.append(sv('path', { d: line(yr), fill: 'none', stroke: css('--ink-3'), 'stroke-width': 2, 'stroke-dasharray': '6 5' }));
  s.append(sv('path', { d: line(ys), fill: 'none', stroke: css('--ink'), 'stroke-width': 3, 'stroke-linejoin': 'round' }));

  const cross = (A: number | null, r: number, fill: string, label?: string) => {
    if (A === null || A >= Amax) return;
    s.append(sv('circle', { cx: X(A), cy: Y(0), r, fill, stroke: css('--surface'), 'stroke-width': 2 }));
    if (label) {
      // Beside the dot, on the side of zero the line has left empty.
      const left = X(A) - m.l > label.length * 7 + 16, side = billsAt(a, Math.max(0, Math.min(Amax, A + (left ? -1 : 1) * Amax * 0.03))).change;
      s.append(sv('text', { class: 'strong', x: X(A) + (left ? -10 : 10), y: Y(0) + (side > 0 ? 18 : -10), 'text-anchor': left ? 'end' : 'start' }, label));
    }
  };
  if (ref) cross(ref.start, 4, css('--ink-3'));
  cross(a.start, 6, css('--ink'), a.start === 0 ? 'already saves' : `saves past ${plus$(a.start!)}`);
  cross(a.end, 6, css('--ink'), `saves only up to ${plus$(a.end ?? 0)}`);

  if (!small) {
    const ends = [{ name: 'This phase', v: ys[ys.length - 1]! }, ...(ref ? [{ name: 'No exemption', v: yr[yr.length - 1]! }] : [])]
      .map((o) => ({ ...o, y: Y(o.v) })).sort((p, q) => p.y - q.y);
    for (let k = 1; k < ends.length; k++) ends[k]!.y = Math.max(ends[k]!.y, ends[k - 1]!.y + 14);
    ends.forEach((o) => s.append(sv('text', { x: m.l + w + 10, y: o.y + 4 }, `${o.name} ${dusd(o.v) || '$0'}`)));
  }

  // Hover: snap to $5k and read both bills.
  const guide = sv('line', { y1: m.t, y2: m.t + h, stroke: css('--axis'), visibility: 'hidden', 'pointer-events': 'none' });
  const dot = sv('circle', { r: 5, fill: css('--ink'), stroke: css('--surface'), 'stroke-width': 2, visibility: 'hidden', 'pointer-events': 'none' });
  s.append(guide, dot);
  const tipRows = (A: number): TipRow[] => {
    const b = billsAt(a, A), slope = A < a.kink ? a.below : a.above, inEx = hasEx && A < a.kink;
    return [
      [dusd(b.change) || '$0', 'against today', css('--ink')],
      ...(ref ? [[dusd(billsAt(ref, A).change) || '$0', 'same ratio, no exemption', css('--ink-3')] as TipRow] : []),
      [usd(b.phase), `a year, against ${usd(b.today)} today`],
      [inEx ? '$0' : usd((slope + a.r0) * STEP), `on the next $10k of building, against ${usd(a.r0 * STEP)} today`],
    ];
  };
  const hit = sv('rect', { x: m.l, y: m.t, width: w, height: h, fill: 'transparent', tabindex: 0, style: 'outline-offset:2px',
    'aria-label': `Hover or use the arrow keys to read the bill at a value of new homes added` });
  let at = 0;
  const show = (A: number, cx: number, cy: number) => {
    at = Math.min(Amax, Math.max(0, Math.round(A / 5000) * 5000));
    const v = billsAt(a, at).change;
    guide.setAttribute('x1', String(X(at))); guide.setAttribute('x2', String(X(at))); guide.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', String(X(at))); dot.setAttribute('cy', String(Y(v))); dot.setAttribute('visibility', 'visible');
    showTip(cx, cy, `${plus$(at)} of new homes`, tipRows(at));
  };
  const off = () => { guide.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); };
  hit.addEventListener('pointermove', (ev) => {
    const p = ev as PointerEvent, box = (hit as SVGGraphicsElement).getBoundingClientRect();
    show(((p.clientX - box.left) / box.width) * Amax, p.clientX, p.clientY);
  });
  hit.addEventListener('pointerleave', off);
  hit.addEventListener('blur', off);
  const keyAt = () => { const b = (hit as SVGGraphicsElement).getBoundingClientRect(); return [b.left + (at / Amax) * b.width, b.top] as const; };
  hit.addEventListener('focus', () => show(at, ...keyAt()));
  hit.addEventListener('keydown', (ev) => {
    const k = (ev as KeyboardEvent).key, stepK = Amax / 50;
    if (k !== 'ArrowRight' && k !== 'ArrowLeft') return;
    ev.preventDefault();
    at = Math.min(Amax, Math.max(0, at + (k === 'ArrowRight' ? stepK : -stepK)));
    show(at, ...keyAt());
  });
  s.append(hit);
  host.replaceChildren(s);

  const pn = `${phaseName(S.phase)} (${ratioText(d)}${hasEx ? `, ${exText(e)} exemption` : ''})`;
  $('added-legend').replaceChildren(
    el('span', {}, key('var(--ink)', true), `${pn}`),
    ...(ref ? [el('span', {}, el('i', { class: 'key line dash' }), 'Same ratio, no exemption')] : []),
  );
  $('added-read').textContent = readText(who, a, ref, hasEx, e, pn, model.total.land / model.total.value);

  const rowsAt = ticks(0, Amax, 8);
  table('added-table', ['Building added', 'Bill today', `Bill, ${phaseName(S.phase).toLowerCase()}`, 'Change', ...(ref ? ['No exemption'] : [])],
    rowsAt.map((A) => {
      const b = billsAt(a, A);
      return [plus$(A), usd(b.today), usd(b.phase), dusd(b.change) || '$0', ...(ref ? [dusd(billsAt(ref, A).change) || '$0'] : [])];
    }));
}

function readText(who: ReturnType<typeof subject>, a: Added, ref: Added | null, hasEx: boolean, e: number, pn: string, cityShare: number): string {
  const f0 = billsAt(a, 0).change;
  const out = [`In ${pn}, ${who.name} ${Math.abs(f0) < 1 ? 'pays the same as today' : `pays ${usd(Math.abs(f0))} a year ${f0 > 0 ? 'more' : 'less'} than today`} as it stands.`];
  const save = (x: number) => (x < 0 ? `adds ${usd(-x * STEP)} to the saving` : `takes ${usd(x * STEP)} back`);
  if (hasEx && a.kink > 0) {
    out.push(`The first ${k$(a.kink)} of new homes is under the ${exText(e)} exemption and untaxed, so each $10k there saves the full ${per(a.r0)} that today's rate would charge.`
      + ` Past it, each $10k is taxed ${per(a.above + a.r0)} and ${save(a.above)}: the line bends.`);
  } else {
    out.push(`${hasEx ? `Its building is already past the ${exText(e)} exemption, so` : 'Here'} each added $10k is taxed ${per(a.above + a.r0)} a year, against ${per(a.r0)} today: it ${save(a.above)}, the same for every $10k.`);
  }
  if (a.start === 0) out.push(a.end === null ? 'It saves at any size.' : `It saves only up to ${plus$(a.end!)} of new homes, because the rate this phase needs is high enough that new building costs more than it does today.`);
  else if (a.start === null) out.push('It never drops below today\'s bill, however much building is added.');
  else out.push(`The bill drops below today's once it adds new homes, an ADU or more units, worth about ${k$(a.start)}${a.end !== null ? `, and stays below only up to ${plus$(a.end)}` : ''}.`);
  if (ref) {
    const rs = ref.start;
    const refText = rs === null ? 'it would never save' : rs === 0 ? 'it would already save'
      : `it would save past ${plus$(rs)}, where its land share falls to the citywide ${Math.round(cityShare * 100)}% (the same at any ratio)`;
    const why = a.start === null || (rs !== null && a.start > rs)
      ? ' The exemption raises the rate on land and on building above it, so a building past the exemption takes more added value to come out ahead.'
      : rs === null || (a.start !== null && a.start < rs) ? ' Here the exemption helps: its untaxed slice outweighs the higher rate.' : '';
    out.push(`At the same ratio with no exemption, ${refText}.${why}`);
  }
  // With no exemption the bill matches today's exactly where the parcel's land share equals the city's, at any ratio.
  const even = who.land / cityShare - who.land - who.impr;
  if (!ref && even > 0 && a.start !== null && a.start > 0) out.push(`That is where its land share falls to the citywide ${Math.round(cityShare * 100)}%, the same break-even at any ratio when there is no exemption.`);
  return out.join(' ');
}
