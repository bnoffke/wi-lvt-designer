// Ratio × exemption matrix: a canvas heatmap of the lens's change, labelled
// contours, each class's no-change line, and the phases as draggable dots.
// Double-clicking the grid adds the next phase.
import type { Agg } from '../model/agg';
import { E_MAX, type Path } from '../model/model';
import { MAXABS, phaseName, PROP, type Ctx, type Lens } from '../state';
import { $, css, el, hex, sv, table } from './dom';
import { dusd, exText, pct, ratioText, share, usd } from './format';
import { hideTip, showTip, type TipRow } from './tip';

const TICKS = [1, 1.5, 2, 3, 4, 6, 10, 25];
const X_TICKS = [...TICKS.map((r) => 1 - 1 / r), 1];

let heatKey = '';
let heat: HTMLCanvasElement | null = null;

function heatmap(ctx: Ctx, lens: Lens | null): HTMLCanvasElement {
  const k = (lens?.key ?? '') + css('--mid') + css('--neg');
  if (k === heatKey && heat) return heat;
  const W = 240, H = 120, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!, img = g.createImageData(W, H);
  const neg = hex(css('--neg')), mid = hex(css('--mid')), pos = hex(css('--pos'));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const v = !lens ? 0 : ctx.model.change(lens.agg, (i + 0.5) / W, (1 - (j + 0.5) / H) * E_MAX);
      const t = Math.min(Math.abs(v) / MAXABS, 1), to = v < 0 ? neg : pos, o = (j * W + i) * 4;
      for (let q = 0; q < 3; q++) img.data[o + q] = mid[q]! + (to[q]! - mid[q]!) * t;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  heatKey = k; heat = c;
  return c;
}

type Pt = [number, number];

type Seg = [Pt, Pt];
/** Near today's corner, in contour units. */
const near0 = (p: Pt) => p[0] < 0.03 && p[1] < 0.05;
const contours = new Map<string, Seg[]>();

/** Marching squares on [0,1]²; returns segments. Cached: the model never changes. */
function contour(ctx: Ctx, k: string, agg: Agg, level: number): Seg[] {
  const ck = `${k}|${level}`, hit = contours.get(ck);
  if (hit) return hit;
  const N = 80, M = 40, segs: Seg[] = [];
  const f = (i: number, j: number) => ctx.model.change(agg, i / N, (j / M) * E_MAX) - level;
  let prev = Array.from({ length: M + 1 }, (_, j) => f(0, j));
  for (let i = 0; i < N; i++) {
    const cur = Array.from({ length: M + 1 }, (_, j) => f(i + 1, j));
    for (let j = 0; j < M; j++) {
      const a = prev[j]!, b = cur[j]!, c = cur[j + 1]!, d = prev[j + 1]!, p: Pt[] = [];
      const cross = (u: number, v: number, x0: number, y0: number, x1: number, y1: number) => {
        if ((u < 0) !== (v < 0)) {
          const t = u / (u - v);
          p.push([(i + x0 + (x1 - x0) * t) / N, (j + y0 + (y1 - y0) * t) / M]);
        }
      };
      cross(a, b, 0, 0, 1, 0); cross(b, c, 1, 0, 1, 1); cross(c, d, 1, 1, 0, 1); cross(d, a, 0, 1, 0, 0);
      for (let q = 0; q + 1 < p.length; q += 2) segs.push([p[q]!, p[q + 1]!]);
    }
    prev = cur;
  }
  contours.set(ck, segs);
  return segs;
}

/**
 * Whether a lens pays more (or less) than today at every point of the grid
 * other than today itself: a vacant lot has no building to discount, and a
 * condo unit with little land gains from any shift. '' when it crosses zero.
 */
export function always(ctx: Ctx, agg: Agg): '' | 'more' | 'less' {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= 40; i++) {
    for (let j = 0; j <= 20; j++) {
      if (!i && !j) continue;
      const v = ctx.model.change(agg, i / 40, (j / 20) * E_MAX);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
  }
  return lo > -1e-9 ? 'more' : hi < 1e-9 ? 'less' : '';
}

/** The median-value home and the headline classes each get a no-change line (except the lens itself). */
function zeroLines(ctx: Ctx): Array<{ key: string; name: string; agg: Agg; color: string }> {
  const out = ctx.model.homes.n ? [{ key: 'typ', name: 'Median-value home', agg: ctx.model.typical, color: '--ink-2' }] : [];
  const rent = ctx.lenses.find((l) => l.key === 'rent');
  if (rent) out.push({ key: 'rent', name: 'Rental homes', agg: rent.agg, color: '--t-rent' });
  for (const g of ctx.groups) if (g.style.tile) out.push({ key: g.key, name: g.name, agg: g.agg, color: g.style.color });
  return out.filter((z) => z.key !== ctx.S.lens);
}

/** Where the Add phase button puts the next phase: one more step the way the path was heading. */
export function suggestNext(path: Path): [number, number] {
  const a = path[path.length - 1]!, b = path[path.length - 2];
  const [dd, de] = b ? [a[0] - b[0], a[1] - b[1]] : [0.25, 0];
  const step: [number, number] = Math.abs(dd) + Math.abs(de) / E_MAX < 0.02 ? [0.1, 0] : [dd, de];
  return [Math.min(Math.max(a[0] + step[0], 0), 1), Math.min(Math.max(a[1] + step[1], 0), E_MAX)];
}

let geo: { inv(cx: number, cy: number): Pt } | null = null;
let drag: { i: number; id: number } | null = null;

export const isDragging = () => drag !== null;

function pointTip(ctx: Ctx, x: number, y: number, [d, e]: Pt, pre = '', hint = '') {
  const lens = ctx.lens(), rows: TipRow[] = [];
  if (lens && ctx.S.lens === PROP) {
    const t0 = ctx.model.tax(lens.agg, 0, 0), t1 = ctx.model.tax(lens.agg, d, e);
    rows.push([`${pct(t1 / t0 - 1, 1)} (${dusd(t1 - t0) || '$0'})`, `${lens.name}, ${usd(t1)} a year`]);
  } else if (lens) rows.push([pct(ctx.model.change(lens.agg, d, e), 1), lens.name]);
  for (const k of ['typ', 'ownmid', 'rent', 'apt', 'com']) {
    const l = ctx.lenses.find((x) => x.key === k);
    if (l && k !== ctx.S.lens) rows.push([pct(ctx.model.change(l.agg, d, e), 1), l.name.replace(/^All /, '')]);
  }
  if (hint) rows.push(['', hint]);
  showTip(x, y, `${pre}${ratioText(d)}, ${exText(e)} exemption`, rows);
}

export function drawMatrix(ctx: Ctx): void {
  const { S } = ctx;
  const host = $('matrix'), W = host.clientWidth, small = W < 560;
  const m = { l: 76, r: 24, t: 14, b: 60 }, w = W - m.l - m.r, h = Math.round(Math.min(Math.max(w * 0.46, 260), 440));
  const X = (d: number) => m.l + d * w, Y = (e: number) => m.t + h - (e / E_MAX) * h;
  geo = {
    inv: (cx, cy) => {
      const r = host.getBoundingClientRect(), px = cx - r.left - m.l, py = m.t + h - (cy - r.top);
      const d = px > w - 8 ? 1 : px < 8 ? 0 : px / w;
      const e = py < 8 ? 0 : py > h - 8 ? E_MAX : Math.round((py / h) * E_MAX / 1000) * 1000;
      return [d, e];
    },
  };
  const lens = ctx.lens(), isProp = S.lens === PROP;
  $('h-matrix').textContent = `${lens?.name ?? 'A specific property'}: tax change by ratio and exemption`;
  propNote(ctx);
  const cv = el('canvas', { style: `left:${m.l}px;top:${m.t}px;width:${w}px;height:${h}px;border-radius:6px`, 'aria-hidden': 'true' });
  const src = heatmap(ctx, lens);
  cv.width = src.width; cv.height = src.height;
  cv.getContext('2d')!.drawImage(src, 0, 0);
  const s = sv('svg', { width: W, height: m.t + h + m.b, style: 'position:relative', role: 'group', 'aria-label': 'Matrix of ratio and exemption with the phases of your path' });
  const hit = sv('rect', { x: m.l, y: m.t, width: w, height: h, fill: 'transparent', class: 'grid-hit' });
  s.append(hit);

  // contours, labelled where they meet the plot interior
  const placed: Pt[] = [];
  /** Label boxes in pixels, so labels never overlap. */
  const boxes: Array<[number, number, number, number]> = [];
  const free = (x: number, y: number, bw: number) => boxes.every(([a, b, c, d]) => x + bw < a || x > c || y + 16 < b || y > d);
  // Labels keep clear of the phase dots.
  for (const [d, e] of S.path) boxes.push([X(d) - 13, Y(e) - 13, X(d) + 13, Y(e) + 13]);
  const ink = css('--ink'), surface = css('--surface');
  // One property's lines are labelled in dollars a year, and go past +60% (a vacant lot can triple).
  const t0 = lens && isProp ? ctx.model.tax(lens.agg, 0, 0) : 0;
  const levels = !lens ? [] : isProp ? [0, -0.4, -0.3, -0.2, -0.1, 0.1, 0.2, 0.3, 0.4, 0.6, 1, 1.5, 2] : [0, -0.4, -0.3, -0.2, -0.1, 0.1, 0.2, 0.3, 0.4];
  const label = (lv: number) => (lv === 0 ? 'no change' : isProp ? `${dusd(lv * t0)}${small ? '' : '/yr'}` : pct(lv));
  for (const lv of levels) {
    let segs = contour(ctx, lens!.key, lens!.agg, lv);
    // Every lens is at zero at today's corner; a line that only touches it isn't one.
    if (lv === 0) segs = segs.filter(([a, b]) => !(near0(a) && near0(b)));
    if (!segs.length) continue;
    s.append(sv('path', {
      d: segs.map(([a, b]) => `M${X(a[0])},${Y(a[1] * E_MAX)}L${X(b[0])},${Y(b[1] * E_MAX)}`).join(''),
      fill: 'none', stroke: ink, 'stroke-width': lv === 0 ? 2 : 1, opacity: lv === 0 ? 0.85 : 0.25, 'pointer-events': 'none',
    }));
    // Centered on the line, but kept inside the plot and off other labels and the dots.
    const bw = label(lv).length * 7;
    const lx = (p: Pt) => Math.min(Math.max(X(p[0]), m.l + bw / 2 + 4), m.l + w - bw / 2 - 4);
    const cand = segs.map((q) => q[0]).filter((p) => p[0] > 0.05 && p[0] < 0.94 && p[1] > 0.08 && p[1] < 0.94)
      .sort((a, b) => Math.abs(a[1] - 0.8) - Math.abs(b[1] - 0.8))
      .find((p) => placed.every((o) => Math.hypot((o[0] - p[0]) * w, (o[1] - p[1]) * h) > 40)
        && free(lx(p) - bw / 2 - 4, Y(p[1] * E_MAX) - 10, bw + 8));
    if (cand) {
      placed.push(cand);
      const x = lx(cand);
      boxes.push([x - bw / 2 - 4, Y(cand[1] * E_MAX) - 10, x + bw / 2 + 4, Y(cand[1] * E_MAX) + 8]);
      s.append(sv('text', {
        class: lv === 0 ? 'strong' : '', x, y: Y(cand[1] * E_MAX) + 4, 'text-anchor': 'middle',
        style: 'fill:var(--ink);paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-opacity:.65;pointer-events:none',
      }, label(lv)));
    }
  }

  // each class's no-change line
  const zl: HTMLElement[] = [];
  for (const g of zeroLines(ctx)) {
    const segs = contour(ctx, g.key, g.agg, 0).filter(([a, b]) => !(near0(a) && near0(b))), color = css(g.color);
    const always = segs.length ? '' : ctx.model.change(g.agg, 0.5, E_MAX / 2) < 0 ? 'less' : 'more';
    zl.push(el('span', {}, el('i', { class: 'key line', style: `width:18px;background:repeating-linear-gradient(90deg,var(${g.color}) 0 6px,transparent 6px 9px)` }), always ? `${g.name} (pay ${always} everywhere)` : g.name));
    if (!segs.length) continue;
    const d = segs.map(([a, b]) => `M${X(a[0])},${Y(a[1] * E_MAX)}L${X(b[0])},${Y(b[1] * E_MAX)}`).join('');
    s.append(
      sv('path', { d, fill: 'none', stroke: surface, 'stroke-width': 4.5, opacity: 0.7, 'pointer-events': 'none' }),
      sv('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-dasharray': '7 4', 'pointer-events': 'none' }),
    );
    const bw = g.name.length * 7.5 + 6;
    const cand = segs.map((q) => q[0]).filter((p) => p[0] > 0.04 && X(p[0]) + bw < m.l + w - 4 && p[1] > 0.06 && p[1] < 0.95)
      .sort((a, b) => b[1] - a[1])
      .find((p) => free(X(p[0]) + 6, Y(p[1] * E_MAX) - 18, bw));
    if (cand) {
      boxes.push([X(cand[0]) + 6, Y(cand[1] * E_MAX) - 18, X(cand[0]) + 6 + bw, Y(cand[1] * E_MAX) - 2]);
      s.append(sv('text', {
        x: X(cand[0]) + 6, y: Y(cand[1] * E_MAX) - 6, 'text-anchor': 'start',
        style: `fill:${color};font-weight:650;paint-order:stroke;stroke:var(--surface);stroke-width:3.5px;pointer-events:none`,
      }, g.name));
    }
  }
  $('zero-legend').replaceChildren(...(zl.length ? [el('span', { class: 'at' }, 'Pays the same as today along:')] : []), ...zl);

  if (!lens) {
    const p = ctx.prop;
    const msg = p.loading ? 'Finding the property…'
      : p.p ? `${p.p.addr} is exempt or has no assessed value, so no plan changes its bill.`
      : p.missing ? 'That parcel is not in this year\'s data. Search for its address above.'
      : 'Search for an address above to shade the grid for one property\'s bill.';
    s.append(sv('text', { class: 'strong', x: m.l + w / 2, y: m.t + h / 2, 'text-anchor': 'middle', style: 'pointer-events:none' }, msg));
  }

  // axes
  let lastX = -99;
  const axis = css('--axis');
  X_TICKS.forEach((d, i) => {
    const x = X(d), end = i === X_TICKS.length - 1;
    s.append(sv('line', { x1: x, x2: x, y1: m.t + h, y2: m.t + h + 6, stroke: axis }));
    const crowd = !end && (x - lastX < 30 || X(1) - x < (small ? 58 : 46));
    if (!crowd) {
      s.append(sv('text', { x: end ? X(1) + 20 : x, y: m.t + h + 30, 'text-anchor': end ? 'end' : 'middle' }, end ? 'Land only' : `1:${TICKS[i]}`));
      lastX = x;
    }
  });
  s.append(sv('text', { x: m.l + w / 2, y: m.t + h + 52, 'text-anchor': 'middle' }, 'Building rate : land rate'));
  for (let e = 0; e <= E_MAX; e += 50000) s.append(sv('text', { x: m.l - 16, y: Y(e) + 4, 'text-anchor': 'end' }, exText(e)));
  s.append(sv('text', { transform: `translate(12 ${m.t + h / 2}) rotate(-90)`, 'text-anchor': 'middle' }, 'Building exemption per parcel'));

  // path
  const pd = S.path.map(([d, e], i) => `${i ? 'L' : 'M'}${X(d)},${Y(e)}`).join('');
  s.append(
    sv('path', { d: pd, fill: 'none', stroke: surface, 'stroke-width': 5, 'stroke-linejoin': 'round', 'pointer-events': 'none', opacity: 0.8 }),
    sv('path', { d: pd, fill: 'none', stroke: ink, 'stroke-width': 2, 'stroke-linejoin': 'round', 'pointer-events': 'none' }),
  );
  const order = S.path.map((_, i) => i).filter((i) => i !== S.phase).concat(S.phase);
  for (const i of order) {
    const [d, e] = S.path[i]!, fixed = i === 0, sel = i === S.phase, r = sel ? 11 : small ? 7 : 9;
    const g = sv('g', {
      class: 'dot' + (fixed ? ' fixed' : ''), tabindex: 0, role: 'button', 'data-phase': i, transform: `translate(${X(d)} ${Y(e)})`,
      'aria-label': `${phaseName(i)}: ratio ${ratioText(d)}, exemption ${exText(e)}${fixed ? ' (fixed)' : ''}`,
    });
    g.append(
      sv('circle', { r: 14, fill: 'transparent' }),
      sv('circle', { class: 'halo', r, fill: sel ? ink : surface, stroke: sel ? surface : ink, 'stroke-width': 2 }),
    );
    if (sel || !small) {
      g.append(sv('text', { 'text-anchor': 'middle', y: 4, style: `font-size:11px;pointer-events:none;font-weight:600;fill:${sel ? surface : ink}` }, i));
    }
    g.addEventListener('pointerdown', (ev) => startDrag(ctx, ev as PointerEvent, i));
    g.addEventListener('keydown', (ev) => dotKey(ctx, ev as KeyboardEvent, i));
    g.addEventListener('focus', () => { if (S.phase !== i) ctx.setPhase(i); });
    s.append(g);
  }
  const focused = (document.activeElement as Element | null)?.closest?.('.dot');
  host.replaceChildren(cv, s);
  // Keep keyboard focus on the grid, on the selected phase (it may have been renumbered).
  if (focused) (host.querySelector(`[data-phase="${S.phase}"]`) as SVGElement | null)?.focus({ preventScroll: true });
  const at = (ev: MouseEvent): Pt => {
    const [d, e] = geo!.inv(ev.clientX, ev.clientY);
    return [Math.min(Math.max(d, 0), 1), Math.min(Math.max(e, 0), E_MAX)];
  };
  hit.addEventListener('pointermove', (ev) => {
    if (drag || !geo) return;
    const pe = ev as PointerEvent;
    pointTip(ctx, pe.clientX, pe.clientY, at(pe), '', `Double-click to add phase ${S.path.length}`);
  });
  hit.addEventListener('dblclick', (ev) => {
    if (!geo) return;
    ev.preventDefault();
    const [d, e] = at(ev as MouseEvent);
    ctx.addPoint(d, e);
    (host.querySelector(`[data-phase="${S.phase}"]`) as SVGElement | null)?.focus({ preventScroll: true });
  });
  hit.addEventListener('pointerleave', hideTip);
  s.addEventListener('pointermove', (ev) => {
    const dot = (ev.target as Element).closest('.dot');
    if (!drag && dot) {
      const i = Number(dot.getAttribute('data-phase'));
      pointTip(ctx, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY, S.path[i]!, `${phaseName(i)} · `);
    }
  });
  s.addEventListener('pointerleave', () => { if (!drag) hideTip(); });
}

function startDrag(ctx: Ctx, ev: PointerEvent, i: number) {
  ev.preventDefault();
  ctx.stopPlay();
  if (i !== 0) drag = { i, id: ev.pointerId };
  ctx.setPhase(i);
  (document.querySelector(`#matrix [data-phase="${i}"]`) as SVGElement | null)?.focus({ preventScroll: true });
}

function dotKey(ctx: Ctx, ev: KeyboardEvent, i: number) {
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && i !== 0) {
    ev.preventDefault();
    ctx.setPhase(i);
    ($('remove') as HTMLButtonElement).click();
    return;
  }
  const step = ({ ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, 5000], ArrowDown: [0, -5000] } as Record<string, [number, number]>)[ev.key];
  if (!step) return;
  ev.preventDefault();
  const p = ctx.S.path[i]!;
  if (i !== 0) ctx.movePoint(i, p[0] + step[0], p[1] + step[1]);
}

/** Window-level drag listeners; call once. `done` runs when a drag ends. */
export function bindDrag(ctx: Ctx, done: () => void): void {
  addEventListener('pointermove', (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id || !geo) return;
    const [d, e] = geo.inv(ev.clientX, ev.clientY);
    ctx.movePoint(drag.i, d, e);
    pointTip(ctx, ev.clientX, ev.clientY, ctx.S.path[drag.i]!, `${phaseName(drag.i)} · `);
  });
  for (const t of ['pointerup', 'pointercancel']) {
    addEventListener(t, () => {
      if (drag) { drag = null; hideTip(); done(); }
    });
  }
}

export function matrixTable(ctx: Ctx): void {
  const lens = ctx.lens();
  const rows: string[][] = [];
  if (!lens) return table('matrix-table', ['Exemption', ...X_TICKS.map(ratioText)], []);
  const t0 = ctx.S.lens === PROP ? ctx.model.tax(lens.agg, 0, 0) : 0;
  const cell = (d: number, e: number) => {
    const c = ctx.model.change(lens.agg, d, e);
    return t0 ? `${pct(c)} (${dusd(c * t0) || '$0'})` : pct(c);
  };
  for (let e = E_MAX; e >= 0; e -= 50000) rows.push([exText(e), ...X_TICKS.map((d) => cell(d, e))]);
  table('matrix-table', ['Exemption', ...X_TICKS.map(ratioText)], rows);
}

/** Forget the cached heatmap (colors changed). */
export function resetHeatmap(): void {
  heatKey = '';
}

/** What the grid says about the property lens's parcel: its values, today's bill and why it moves. */
function propNote(ctx: Ctx): void {
  const host = $('prop-note'), p = ctx.prop.p, { model, S } = ctx;
  host.hidden = S.lens !== PROP || !p?.agg;
  if (host.hidden || !p?.agg) return;
  const a = p.agg, t0 = model.tax(a, 0, 0), group = ctx.groups[ctx.data.group[p.k]!]?.name ?? '';
  const ls = a.land / a.value, city = model.total.land / model.total.value, lvai = ls / city;
  const way = always(ctx, a);
  const actual = Number.isFinite(p.actual) && p.actual > 0
    ? ` Its ${ctx.data.year} bill on the tax roll was ${usd(p.actual)}; the model leaves out credits, special charges and school district differences.` : '';
  const why = way === 'more'
    ? (p.impr < 1 ? ' It has no building, so every step toward land raises its bill, and every exemption is paid for by a higher land rate.'
      : ' Its building is small next to its land, so it pays more at every point on the grid.')
    : way === 'less' ? ' So little of its value is land that it pays less at every point on the grid.'
    : ' The solid line is where it pays the same as today.';
  host.replaceChildren(
    el('b', {}, p.addr), ` · ${group} · land ${usd(p.land)}, building ${usd(p.impr)}. Modeled at one rate, it pays ${usd(t0)} a year today.${actual}`,
    ` Land is ${share(ls)} of its value against ${share(city)} citywide (a land value alignment index of ${lvai.toFixed(2)}), so at land only it pays ${pct(model.change(a, 1, 0))} (${dusd(model.tax(a, 1, 0) - t0)}).${why}`,
  );
}
