// Boot: manifest → parcels (web asset or IndexedDB) → model and presets →
// page; the map loads in its own chunk behind it.
import './theme.css';
import { orderLabels, styleFor } from './config/groups';
import { loadParcels, type ParcelData } from './data/lvt';
import { fetchManifest } from './data/manifest';
import { Model, type PresetKey } from './model/model';
import { clampPt, readHash, resample, writeHash, type Ctx, type Group, type Lens, type State } from './state';
import { drawLines, drawPays, drawQuint } from './ui/charts';
import { $, $input, el } from './ui/dom';
import { usd } from './ui/format';
import { mountMapCard, perf, type MapCard } from './ui/mapcard';
import { bindDrag, drawMatrix, isDragging, matrixTable, resetHeatmap } from './ui/matrix';
import { drawMethod, drawShift, drawTiles } from './ui/sections';
import { hideTip } from './ui/tip';
import { E_MAX, HORIZONS } from './model/model';

const PLACE = 'City of Madison';

const NOTES: Record<PresetKey | 'custom', string> = {
  cushioned: 'Cuts apartment taxes by equal steps each year. An exemption grows alongside the ratio to hold the median-value home near its current bill in the early years, then retires as the increase phases in.',
  ratio: 'Shifts from buildings to land with no exemption. Apartments fall at the same pace as the cushioned path, and the increase on homes starts in the first year.',
  exemption: 'Grants a building exemption before changing the ratio. Homeowners see early cuts, but apartments and commercial pay more until the ratio catches up.',
  custom: 'Your own path. Dots can be dragged in either direction. Year 0 is today and the last year is land only.',
};

function setStatus(text: string, error = false) {
  const s = $('status');
  s.classList.toggle('error', error);
  s.replaceChildren(...(text ? [el('span', { class: 'spinner' }), text] : []));
}

function buildContext(data: ParcelData): Omit<Ctx, 'S' | 'update' | 'setYear' | 'movePoint' | 'stopPlay' | 'dragging'> {
  const labels = orderLabels(data.labels);
  const styles = labels.map((l, i) => styleFor(l, i));
  const model = new Model({
    levy: data.levy,
    groups: styles.map((s, i) => ({ key: s.key, label: labels[i]!, home: s.home })),
    group: data.group, land: data.land, impr: data.impr,
  });
  const groups: Group[] = styles.map((style, i) => ({ key: style.key, label: labels[i]!, name: style.name, style, agg: model.group(style.key)! }));
  const lenses: Lens[] = [
    ...(model.homes.n ? [{ key: 'typ', name: 'Median-value home', agg: model.typical }] : []),
    ...groups.map((g) => ({ key: g.key, name: g.key === 'other' ? g.name : `All ${g.name.replace(/^./, (c) => c.toLowerCase())}`, agg: g.agg })),
  ];
  const t0 = performance.now();
  const presets = model.presets();
  performance.measure('presets', { start: t0 });
  return { model, data, place: PLACE, groups, group: (k) => groups.find((g) => g.key === k), lenses, presets };
}

async function boot() {
  performance.mark('app:start');
  setStatus('Loading parcel data…');
  const manifest = await fetchManifest();
  const data = await loadParcels(manifest);
  performance.mark('data:ready');
  setStatus('Building the model…');
  await new Promise((r) => setTimeout(r, 0)); // let the status paint
  const base = buildContext(data);
  performance.mark('model:ready');

  let map: MapCard | null = null;
  let timer = 0;
  const S: State = readHash(location.hash, base.presets, base.lenses.map((l) => l.key));
  const ctx: Ctx = {
    ...base, S,
    update,
    setYear(i) { S.year = i; update(); },
    movePoint(i, d, e) { S.path[i] = clampPt(d, e); S.preset = 'custom'; update(); },
    stopPlay,
    dragging: isDragging,
  };

  const usePreset = (k: PresetKey) => { S.preset = S.base = k; S.path = resample(base.presets[k], S.h); };
  const saveHash = () => history.replaceState(null, '', writeHash(S));

  // ---- exact-value editor for the selected year ----------------------------
  const RMAX = 1 / (1 - 0.99);
  let edMsg = '';
  function drawEditor() {
    const i = S.year, [d, e] = S.path[i]!, fixed = i === 0 || i === S.h;
    $('ed-year').textContent = i === 0 ? 'Today' : `Year ${i} of ${S.h}`;
    $input('ed-ratio').value = d >= 1 ? '∞' : String(+(1 / (1 - d)).toFixed(2));
    $input('ed-ex').value = Math.round(e).toLocaleString('en-US');
    $input('ed-ratio').disabled = $input('ed-ex').disabled = fixed;
    $('ed-msg').textContent = i === 0 ? 'Today is fixed.' : i === S.h ? 'The last year is fixed at land only.' : edMsg;
    edMsg = '';
  }
  function commitEditor(which: 'ed-ratio' | 'ed-ex') {
    const i = S.year;
    if (i === 0 || i === S.h) return;
    const text = $input(which).value.replace(/[$,\s]/g, '').replace(/^1:/, ''), v = Number(text), [d, e] = S.path[i]!;
    if (text === '' || !Number.isFinite(v)) { edMsg = 'Enter a number.'; return drawEditor(); }
    const [lo, hi] = which === 'ed-ratio' ? [1, RMAX] : [0, E_MAX], c = Math.min(Math.max(v, lo), hi);
    if (c !== v) edMsg = which === 'ed-ratio' ? `Ratio runs from 1 to ${Math.round(RMAX)}.` : `Exemption runs from $0 to ${usd(E_MAX)}.`;
    stopPlay();
    if (which === 'ed-ratio') ctx.movePoint(i, 1 - 1 / c, e); else ctx.movePoint(i, d, c);
  }
  for (const id of ['ed-ratio', 'ed-ex'] as const) {
    $(id).addEventListener('change', () => commitEditor(id));
    $(id).addEventListener('focus', () => { stopPlay(); $input(id).select(); });
  }
  $('editor').addEventListener('submit', (ev) => ev.preventDefault());

  // ---- controls --------------------------------------------------------------
  function stopPlay() {
    if (timer) { clearInterval(timer); timer = 0; }
    $('play').textContent = '▶';
    $('play').setAttribute('aria-label', 'Play through the years');
  }
  $('play').addEventListener('click', () => {
    if (timer) return stopPlay();
    if (S.year >= S.h) S.year = -1;
    $('play').textContent = '❚❚';
    $('play').setAttribute('aria-label', 'Pause');
    const tick = () => { S.year++; update(); if (S.year >= S.h) stopPlay(); };
    timer = window.setInterval(tick, 900);
    tick();
  });
  $('year').addEventListener('input', () => { stopPlay(); S.year = Number($input('year').value); update(); });
  $('preset').addEventListener('change', () => { usePreset(($('preset') as HTMLSelectElement).value as PresetKey); update(); });
  $('reset').addEventListener('click', () => { usePreset(S.base); update(); });
  $('lens').addEventListener('change', () => { S.lens = ($('lens') as HTMLSelectElement).value; update(); });
  base.lenses.forEach((l) => $('lens').append(el('option', { value: l.key }, l.name)));
  for (const h of HORIZONS) {
    const b = el('button', { type: 'button', 'data-h': h }, `${h} years`);
    b.addEventListener('click', () => {
      stopPlay();
      const f = S.year / S.h;
      S.h = h;
      S.path = S.preset === 'custom' ? resample(S.path, h) : resample(base.presets[S.preset], h);
      S.year = Math.round(f * h);
      update();
    });
    $('horizon').append(b);
  }

  function update() {
    hideTip();
    const y = $input('year');
    y.max = String(S.h); y.value = String(S.year);
    $('yearlab').textContent = S.year === 0 ? 'Today' : `Year ${S.year} of ${S.h}`;
    ($('preset') as HTMLSelectElement).value = S.preset;
    ($('lens') as HTMLSelectElement).value = S.lens;
    $('preset-note').textContent = NOTES[S.preset];
    document.querySelectorAll('#horizon button').forEach((b) => b.setAttribute('aria-pressed', String(Number((b as HTMLElement).dataset.h) === S.h)));
    drawMatrix(ctx); drawEditor(); matrixTable(ctx); drawTiles(ctx);
    map?.update();
    drawLines(ctx); drawPays(ctx); drawShift(ctx); drawQuint(ctx);
    if (!isDragging()) saveHash();
  }

  bindDrag(ctx, () => { saveHash(); map?.update(); });
  $('where').textContent = `${PLACE}, Wisconsin · ${data.year} assessments and tax roll`;
  setStatus('');
  $('app').hidden = false;
  drawMethod(ctx);
  update();
  performance.mark('page:painted');
  map = mountMapCard(ctx, manifest, saveHash);
  map.update();

  addEventListener('hashchange', () => {
    const next = readHash(location.hash, base.presets, base.lenses.map((l) => l.key));
    Object.assign(S, next);
    update();
  });
  let lastW = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; update(); } });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { resetHeatmap(); update(); });

  // For QA scripts (qa/*.py).
  (window as unknown as { __lvt: unknown }).__lvt = { ctx, perf, change: (k: string, d: number, e: number) => {
    const l = base.lenses.find((x) => x.key === k);
    return l ? base.model.change(l.agg, d, e) : NaN;
  } };
}

boot().catch((e) => {
  console.error(e);
  setStatus(`Could not load the data: ${e instanceof Error ? e.message : String(e)}`, true);
});
