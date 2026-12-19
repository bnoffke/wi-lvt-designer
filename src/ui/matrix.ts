// Ratio × exemption matrix: a canvas heatmap of the lens's change, labelled
// contours, and the yearly path as draggable dots.
import { E_MAX } from '../model/model';
import { MAXABS, type Ctx, type Lens } from '../state';
import { $, css, hex, sv, table, el } from './dom';
import { exText, pct, ratioText } from './format';
import { hideTip, showTip, type TipRow } from './tip';

const TICKS = [1, 1.5, 2, 3, 4, 6, 10, 25];
const X_TICKS = [...TICKS.map((r) => 1 - 1 / r), 1];

let heatKey = '';
let heat: HTMLCanvasElement | null = null;

function heatmap(ctx: Ctx, lens: Lens): HTMLCanvasElement {
  const k = lens.key + css('--mid') + css('--neg');
  if (k === heatKey && heat) return heat;
  const W = 240, H = 120, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!, img = g.createImageData(W, H);
  const neg = hex(css('--neg')), mid = hex(css('--mid')), pos = hex(css('--pos'));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const v = ctx.model.change(lens.agg, (i + 0.5) / W, (1 - (j + 0.5) / H) * E_MAX);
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

/** Marching squares on [0,1]²; returns segments. */
function contour(ctx: Ctx, lens: Lens, level: number): Array<[Pt, Pt]> {
  const N = 80, M = 40, segs: Array<[Pt, Pt]> = [];
  const f = (i: number, j: number) => ctx.model.change(lens.agg, i / N, (j / M) * E_MAX) - level;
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
  return segs;
}

let geo: { inv(cx: number, cy: number): Pt } | null = null;
let drag: { i: number; id: number } | null = null;

export const isDragging = () => drag !== null;

function pointTip(ctx: Ctx, x: number, y: number, [d, e]: Pt, pre = '') {
  const lens = ctx.lenses.find((l) => l.key === ctx.S.lens)!;
  const rows: TipRow[] = [[pct(ctx.model.change(lens.agg, d, e), 1), lens.name]];
  for (const k of ['typ', 'apt', 'com']) {
    const l = ctx.lenses.find((x) => x.key === k);
    if (l && k !== ctx.S.lens) rows.push([pct(ctx.model.change(l.agg, d, e), 1), l.name.replace(/^All /, '')]);
  }
  showTip(x, y, `${pre}${ratioText(d)}, ${exText(e)} exemption`, rows);
}

export function drawMatrix(ctx: Ctx): void {
  const { S } = ctx;
  const host = $('matrix'), W = host.clientWidth, small = W < 560;
  const m = { l: 76, r: 24, t: 14, b: 60 }, w = W - m.l - m.r, h = Math.round(Math.min(Math.max(w * 0.46, 260), 440));
  const X = (d: number) => m.l + d * w, Y = (e: number) => m.t + h - (e / E_MAX) * h;
  geo = {
    inv: (cx, cy) => {
      const r = host.getBoundingClientRect();
      return [(cx - r.left - m.l) / w, ((m.t + h - (cy - r.top)) / h) * E_MAX];
    },
  };
  const lens = ctx.lenses.find((l) => l.key === S.lens)!;
  $('h-matrix').textContent = `${lens.name}: tax change by ratio and exemption`;
  const cv = el('canvas', { style: `left:${m.l}px;top:${m.t}px;width:${w}px;height:${h}px;border-radius:6px`, 'aria-hidden': 'true' });
  const src = heatmap(ctx, lens);
  cv.width = src.width; cv.height = src.height;
  cv.getContext('2d')!.drawImage(src, 0, 0);
  const s = sv('svg', { width: W, height: m.t + h + m.b, style: 'position:relative', role: 'group', 'aria-label': 'Matrix of ratio and exemption with the yearly path' });
  const hit = sv('rect', { x: m.l, y: m.t, width: w, height: h, fill: 'transparent' });
  s.append(hit);

  // contours, labelled where they meet the plot interior
  const placed: Pt[] = [];
  const ink = css('--ink'), surface = css('--surface');
  for (const lv of [0, -0.4, -0.3, -0.2, -0.1, 0.1, 0.2, 0.3, 0.4]) {
    const segs = contour(ctx, lens, lv);
    if (!segs.length) continue;
    s.append(sv('path', {
      d: segs.map(([a, b]) => `M${X(a[0])},${Y(a[1] * E_MAX)}L${X(b[0])},${Y(b[1] * E_MAX)}`).join(''),
      fill: 'none', stroke: ink, 'stroke-width': lv === 0 ? 2 : 1, opacity: lv === 0 ? 0.85 : 0.25, 'pointer-events': 'none',
    }));
    const cand = segs.map((q) => q[0]).filter((p) => p[0] > 0.05 && p[0] < 0.94 && p[1] > 0.08 && p[1] < 0.94)
      .sort((a, b) => Math.abs(a[1] - 0.8) - Math.abs(b[1] - 0.8))
      .find((p) => placed.every((o) => Math.hypot((o[0] - p[0]) * w, (o[1] - p[1]) * h) > 40));
    if (cand) {
      placed.push(cand);
      s.append(sv('text', {
        class: lv === 0 ? 'strong' : '', x: X(cand[0]), y: Y(cand[1] * E_MAX) + 4, 'text-anchor': 'middle',
        style: 'fill:var(--ink);paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-opacity:.65;pointer-events:none',
      }, lv === 0 ? 'no change' : pct(lv)));
    }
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
  const order = S.path.map((_, i) => i).filter((i) => i !== S.year).concat(S.year);
  for (const i of order) {
    const [d, e] = S.path[i]!, fixed = i === 0 || i === S.h, sel = i === S.year, r = sel ? 11 : small ? 7 : 9;
    const g = sv('g', {
      class: 'dot' + (fixed ? ' fixed' : ''), tabindex: 0, role: 'button', 'data-year': i, transform: `translate(${X(d)} ${Y(e)})`,
      'aria-label': `Year ${i}: ratio ${ratioText(d)}, exemption ${exText(e)}${fixed ? ' (fixed)' : ''}`,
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
    g.addEventListener('focus', () => { if (S.year !== i) ctx.setYear(i); });
    s.append(g);
  }
  const focused = (document.activeElement as Element | null)?.closest?.('.dot');
  const fy = focused?.getAttribute('data-year') ?? null;
  host.replaceChildren(cv, s);
  if (fy !== null) (host.querySelector(`[data-year="${fy}"]`) as SVGElement | null)?.focus({ preventScroll: true });
  hit.addEventListener('pointermove', (ev) => {
    if (drag || !geo) return;
    const pe = ev as PointerEvent, [d, e] = geo.inv(pe.clientX, pe.clientY);
    pointTip(ctx, pe.clientX, pe.clientY, [Math.min(Math.max(d, 0), 1), Math.min(Math.max(e, 0), E_MAX)]);
  });
  hit.addEventListener('pointerleave', hideTip);
  s.addEventListener('pointermove', (ev) => {
    const dot = (ev.target as Element).closest('.dot');
    if (!drag && dot) {
      const i = Number(dot.getAttribute('data-year'));
      pointTip(ctx, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY, S.path[i]!, `Year ${i} · `);
    }
  });
  s.addEventListener('pointerleave', () => { if (!drag) hideTip(); });
}

function startDrag(ctx: Ctx, ev: PointerEvent, i: number) {
  ev.preventDefault();
  ctx.stopPlay();
  if (i !== 0 && i !== ctx.S.h) drag = { i, id: ev.pointerId };
  ctx.setYear(i);
  (document.querySelector(`#matrix [data-year="${i}"]`) as SVGElement | null)?.focus({ preventScroll: true });
}

function dotKey(ctx: Ctx, ev: KeyboardEvent, i: number) {
  const step = ({ ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, 5000], ArrowDown: [0, -5000] } as Record<string, [number, number]>)[ev.key];
  if (!step) return;
  ev.preventDefault();
  const p = ctx.S.path[i]!;
  if (i !== 0 && i !== ctx.S.h) ctx.movePoint(i, p[0] + step[0], p[1] + step[1]);
}

/** Window-level drag listeners; call once. `done` runs when a drag ends. */
export function bindDrag(ctx: Ctx, done: () => void): void {
  addEventListener('pointermove', (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id || !geo) return;
    const [d, e] = geo.inv(ev.clientX, ev.clientY);
    ctx.movePoint(drag.i, d, e);
    pointTip(ctx, ev.clientX, ev.clientY, ctx.S.path[drag.i]!, `Year ${drag.i} · `);
  });
  for (const t of ['pointerup', 'pointercancel']) {
    addEventListener(t, () => {
      if (drag) { drag = null; hideTip(); done(); }
    });
  }
}

export function matrixTable(ctx: Ctx): void {
  const lens = ctx.lenses.find((l) => l.key === ctx.S.lens)!;
  const rows: string[][] = [];
  for (let e = E_MAX; e >= 0; e -= 50000) rows.push([exText(e), ...X_TICKS.map((d) => pct(ctx.model.change(lens.agg, d, e)))]);
  table('matrix-table', ['Exemption', ...X_TICKS.map(ratioText)], rows);
}

/** Forget the cached heatmap (colors changed). */
export function resetHeatmap(): void {
  heatKey = '';
}
