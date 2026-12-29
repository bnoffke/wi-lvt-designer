// "Renters and homeowners": who pays less, by tenure, housing type and
// neighborhood, for the selected phase. Counts homes, not tax bills.
import { loadCensus, MEASURES, unreliable, type CensusTable, type Geo } from '../data/census';
import type { Manifest } from '../data/manifest';
import { change, HOUSING_TYPES, TENURES, type Cell, type Cells, type Tenure } from '../model/tenure';
import { phaseName, type Ctx } from '../state';
import { $, css, el, key, sv, table, type Cell as TCell } from './dom';
import { count, dusd, k$, pct, share, usd } from './format';
import { keyTip, type TipRow } from './tip';

/** Groups smaller than this are left out: too few homes to say anything about. */
export const MIN_HOMES = 30;

export const TENURE_STYLE: Record<Tenure, { name: string; short: string; color: string }> = {
  rent: { name: 'Rental homes, 2+ units', short: 'Rental homes', color: '--t-rent' },
  own: { name: 'Owner homes', short: 'Owner homes', color: '--t-own' },
  unsure: { name: 'No credit: rented or unclaimed', short: 'No credit', color: '--t-unsure' },
};
const TYPE_NAMES: Record<string, string> = { Condo: 'Condos', 'Single-family': 'Single-family' };
const typeName = (t: string) => TYPE_NAMES[t] ?? t.replace('-', '–');

interface Row { label: string; sub: string; cells: Cells }

/** Grouped horizontal bars around zero: one row per group, one bar per tenure. */
function bars(host: HTMLElement, rows: Row[], aria: string): void {
  const W = host.clientWidth, small = W < 560;
  const shown = (r: Row) => TENURES.filter((t) => r.cells[t].homes >= MIN_HOMES);
  const live = rows.filter((r) => shown(r).length);
  const all = live.flatMap((r) => shown(r).map((t) => change(r.cells[t])));
  const step = 0.1, R = (v: number) => Math.ceil(Math.abs(v) / step - 1e-9) * step;
  const lo = -Math.max(0.1, R(Math.min(0, ...all))), hi = Math.max(0.1, R(Math.max(0, ...all)));
  const m = { l: small ? 112 : 200, r: 48, t: 8, b: 28 }, bh = 14, gap = 2, pad = 14;
  const w = W - m.l - m.r - 48; // 48: room for a label left of the longest bar
  const X = (v: number) => m.l + 48 + ((v - lo) / (hi - lo)) * w;
  let y = m.t;
  const at = live.map((r) => { const h = shown(r).length * (bh + gap) - gap + pad, y0 = y; y += Math.max(h, small ? 36 : 40); return { y0, h: y - y0 }; });
  const H = y;
  const s = sv('svg', { width: W, height: H + m.b, role: 'group', 'aria-label': aria });
  const tick = [0.1, 0.2, 0.5, 1].find((t) => (t / (hi - lo)) * w >= 44) ?? 2;
  for (let k = Math.ceil(lo / tick - 1e-9); k <= Math.floor(hi / tick + 1e-9); k++) {
    const v = k * tick;
    s.append(
      sv('line', { x1: X(v), x2: X(v), y1: m.t, y2: H, stroke: css(k === 0 ? '--axis' : '--grid') }),
      sv('text', { x: X(v), y: H + 18, 'text-anchor': 'middle', class: 'num' }, pct(v)),
    );
  }
  live.forEach((r, i) => {
    const { y0, h } = at[i]!, ts = shown(r), cy = y0 + h / 2;
    s.append(sv('text', { class: 'strong', x: m.l - 12, y: r.sub ? cy - 2 : cy + 4, 'text-anchor': 'end' }, r.label));
    if (r.sub) s.append(sv('text', { x: m.l - 12, y: cy + 13, 'text-anchor': 'end' }, r.sub));
    const top = cy - (ts.length * (bh + gap) - gap) / 2;
    ts.forEach((t, j) => {
      const c = r.cells[t], v = change(c), by = top + j * (bh + gap), x0 = X(0), x1 = X(v), dir = v < 0 ? -1 : 1;
      const len = Math.abs(x1 - x0), q = Math.min(4, len);
      if (len > 0.5) {
        s.append(sv('path', {
          d: `M${x0},${by}H${x1 - dir * q}Q${x1},${by} ${x1},${by + q}V${by + bh - q}Q${x1},${by + bh} ${x1 - dir * q},${by + bh}H${x0}Z`,
          fill: css(TENURE_STYLE[t].color),
        }));
      }
      s.append(sv('text', { class: 'strong num', x: x1 + dir * 6, y: by + bh / 2 + 4, 'text-anchor': dir < 0 ? 'end' : 'start' }, pct(v) || '0%'));
      const hit = sv('rect', {
        x: 0, y: by - 1, width: W, height: bh + 2, fill: 'transparent', tabindex: 0, style: 'outline-offset:-2px',
        'aria-label': `${r.label}, ${TENURE_STYLE[t].name}: ${pct(v, 1)}`,
      });
      keyTip(hit, `${r.label} · ${TENURE_STYLE[t].name}`, () => cellTip(c));
      s.append(hit);
    });
  });
  host.replaceChildren(live.length ? s : el('p', { class: 'empty' }, `No group here has ${MIN_HOMES} homes.`));
}

const cellTip = (c: Cell): TipRow[] => [
  [pct(change(c), 1), 'change in average tax per home'],
  [usd(c.plan / c.homes), `a home, from ${usd(c.today / c.homes)}`],
  [share(c.less / c.homes), 'of these homes pay less'],
  [count(Math.round(c.homes)), 'homes'],
];

const cellRow = (c: Cell): TCell[] => [
  count(Math.round(c.homes)), usd(c.today / c.homes), usd(c.plan / c.homes),
  `${dusd((c.plan - c.today) / c.homes) || '$0'} (${pct(change(c), 1)})`, share(c.less / c.homes),
];
const HEAD = ['Homes', 'Avg tax per home today', 'In this phase', 'Change', 'Pay less'];

function rowsTable(host: string, first: string, rows: Row[]): void {
  table(host, [first, '', ...HEAD], rows.flatMap((r) => TENURES.filter((t) => r.cells[t].homes >= MIN_HOMES)
    .map((t) => [r.label + (r.sub ? ` (${r.sub})` : ''), [key(`var(${TENURE_STYLE[t].color})`), TENURE_STYLE[t].short], ...cellRow(r.cells[t])] as TCell[])));
}

const sum = (cs: Cell[]): Cell => cs.reduce((a, c) => ({ homes: a.homes + c.homes, today: a.today + c.today, plan: a.plan + c.plan, less: a.less + c.less }), { homes: 0, today: 0, plan: 0, less: 0 });

/** Census tables as they arrive, by geography. */
const tables = new Map<Geo, CensusTable>();
let manifest: Manifest | null = null;
let failed = false;

/** Wire the section's controls; call once. */
export function mountTenure(ctx: Ctx, m: Manifest): void {
  manifest = m;
  if (!ctx.tenure) return;
  const S = ctx.S, measure = $('t-measure') as HTMLSelectElement, type = $('t-type') as HTMLSelectElement;
  MEASURES.forEach((x) => measure.append(el('option', { value: x.key }, x.name)));
  type.append(el('option', { value: '' }, 'All homes'), ...HOUSING_TYPES.map((t) => el('option', { value: t }, typeName(t))));
  measure.addEventListener('change', () => { S.measure = measure.value; ctx.update(); });
  type.addEventListener('change', () => { S.htype = type.value; ctx.update(); });
  document.querySelectorAll<HTMLButtonElement>('#t-geo button').forEach((b) => b.addEventListener('click', () => { S.geo = b.dataset.g as Geo; ctx.update(); }));
}

export function drawTenure(ctx: Ctx): void {
  const { S, tenure } = ctx, [d, e] = S.path[S.phase]!, today = S.phase === 0;
  $('tenure-body').hidden = !tenure;
  $('tenure-missing').hidden = !!tenure;
  if (!tenure) return;
  const when = phaseName(S.phase).toLowerCase();
  $('h-tenure').textContent = today ? 'Renters and homeowners today' : `Renters and homeowners: ${when} compared with today`;

  const all = tenure.all(d, e), every = sum(TENURES.map((t) => all[t]));
  const tile = (name: string, c: Cell, color?: string) => el('div', { class: 'tile' },
    el('div', { class: 'l' }, ...(color ? [key(`var(${color})`), ' '] : []), name),
    el('div', { class: 'v' }, today ? count(Math.round(c.homes)) : `${Math.round((c.less / c.homes) * 100)}% pay less`),
    el('div', { class: 'd' }, today ? `homes, ${usd(c.today / c.homes)} a year each`
      : `${count(Math.round(c.less))} of ${count(Math.round(c.homes))} homes`),
    ...(today ? [] : [el('div', { class: 'd' }, `Average ${pct(change(c), 1)}, or ${dusd((c.plan - c.today) / c.homes) || '$0'} a year`)]));
  $('tenure-tiles').replaceChildren(...TENURES.map((t) => tile(TENURE_STYLE[t].name, all[t], TENURE_STYLE[t].color)), tile('All homes', every));
  $('tenure-legend').replaceChildren(...TENURES.map((t) => el('span', {}, key(`var(${TENURE_STYLE[t].color})`), TENURE_STYLE[t].name)));

  const byType = tenure.cells(d, e, HOUSING_TYPES.length, tenure.type);
  const typeRows: Row[] = HOUSING_TYPES.map((t, i) => ({ label: typeName(t), sub: `${count(Math.round(sum(TENURES.map((x) => byType[i]![x])).homes))} homes`, cells: byType[i]! }));
  const pick = 'Select a phase to compare it with today.';
  if (today) $('tenure-type').replaceChildren(el('p', { class: 'empty' }, pick));
  else bars($('tenure-type'), typeRows, 'Bars of change in tax per home by housing type and tenure');
  rowsTable('tenure-type-table', 'Housing type', typeRows);

  // ---- by neighborhood ----
  ($('t-measure') as HTMLSelectElement).value = S.measure;
  ($('t-type') as HTMLSelectElement).value = S.htype;
  document.querySelectorAll<HTMLButtonElement>('#t-geo button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.g === S.geo)));
  const host = $('tenure-hood'), census = tables.get(S.geo);
  if (!census) {
    host.replaceChildren(el('p', { class: 'empty' }, failed ? 'The census figures could not load.' : 'Loading census figures…'));
    $('tenure-hood-read').textContent = '';
    $('tenure-hood-table').replaceChildren();
    if (!failed && manifest) {
      const geo = S.geo;
      void loadCensus(manifest, geo).then((t) => tables.set(geo, t), (err) => { failed = true; console.error(err); }).then(() => drawTenure(ctx));
    }
    return;
  }
  const ms = MEASURES.find((x) => x.key === S.measure)!, est = census.col(ms.col), moe = census.col(`${ms.col}_moe`);
  const { names, of } = ctx.data.areas[S.geo], rowOf = names.map((g) => census.row.get(g) ?? -1);
  const value = Float64Array.from(tenure.idx, (k) => { const r = of[k]! < 0 ? -1 : rowOf[of[k]!]!; return r < 0 || !est ? NaN : est[r]!; });
  const { key: q, range } = tenure.fifths(value);
  const htype = S.htype ? HOUSING_TYPES.indexOf(S.htype as (typeof HOUSING_TYPES)[number]) : -1;
  const f = (v: number) => (ms.fmt === 'usd' ? (v < 10_000 ? usd(v) : k$(v)) : `${Math.round(v * 100)}%`);
  const names5 = [ms.low, 'Second fifth', 'Middle fifth', 'Fourth fifth', ms.high];
  const cells = tenure.cells(d, e, 5, q, htype);
  const hoodRows: Row[] = cells.map((c, i) => ({ label: names5[i]!, sub: Number.isFinite(range[i]![0]) ? `${f(range[i]![0])} to ${f(range[i]![1])}` : '', cells: c }));
  if (today) host.replaceChildren(el('p', { class: 'empty' }, pick));
  else bars(host, hoodRows, `Bars of change in tax per home by neighborhood ${ms.name.toLowerCase()} and tenure`);
  rowsTable('tenure-hood-table', ms.name, hoodRows);

  // How far to trust the ranking: homes in areas with a wide margin or no figure.
  let shaky = 0, none = 0, homes = 0;
  for (let i = 0; i < tenure.idx.length; i++) {
    if (htype >= 0 && tenure.type[i] !== htype) continue;
    const a = of[tenure.idx[i]!]!, r = a < 0 ? -1 : rowOf[a]!, h = tenure.homes[i]!;
    homes += h;
    if (!Number.isFinite(value[i]!)) none += h;
    else if (r >= 0 && unreliable(est![r]!, moe?.[r] ?? NaN)) shaky += h;
  }
  $('tenure-hood-read').textContent = `Each fifth holds about the same number of homes, ranked by the figure for their ${S.geo === 'tracts' ? 'census tract' : 'block group'}. `
    + `${share(shaky / homes)} of ${S.htype ? 'these ' : ''}homes are in areas where that figure has a wide margin of error`
    + (none ? `, and ${share(none / homes)} are left out because it isn't published` : '') + '.'
    + (S.geo === 'block_groups' && shaky / homes > 0.25 ? ' Tracts are larger and steadier.' : '');
}
