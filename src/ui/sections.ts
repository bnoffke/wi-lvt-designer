// Headline tiles, the levy shift table and the method notes.
import type { Agg } from '../model/agg';
import { PROP, type Ctx } from '../state';
import { MEDIAN_BAND } from '../data/census';
import { $, el, key, table, type Cell } from './dom';
import { count, dusd, k$, musd, pct, share, usd, word } from './format';

/** The property lens's parcel, when the grid shows one with a bill. */
export function shownProperty(ctx: Ctx) {
  const p = ctx.prop.p;
  return ctx.S.lens === PROP && p?.agg ? { p, agg: p.agg } : null;
}

export function drawTiles(ctx: Ctx): void {
  const { S, model } = ctx;
  const [d, e] = S.path[S.phase]!, r = model.rate(d, e);
  $('h-phase').textContent = S.phase === 0 ? 'Today' : `Phase ${S.phase} of ${S.path.length - 1}`;
  $('phase-sub').textContent = S.phase === 0
    ? `One rate on land and buildings: ${(r * 1000).toFixed(2)} per $1,000 of value.`
    : `Per $1,000 of value: land ${(r * 1000).toFixed(2)}, buildings ${(r * (1 - d) * 1000).toFixed(2)}${e >= 500 && d < 1 ? ` after the first ${usd(e)}` : ''}. Today both pay ${(model.rate(0, 0) * 1000).toFixed(2)}.`;
  const tiles: Array<[string, string, string, string?]> = [
    ['Ratio', d > 0.995 ? 'Land only' : '1:' + +(1 / (1 - d)).toFixed(2), 'buildings : land'],
    ['Exemption', d >= 1 ? 'None needed' : usd(e), d >= 1 ? 'buildings are untaxed' : 'per parcel, buildings only'],
  ];
  const sp = shownProperty(ctx);
  if (sp) {
    const t0 = model.tax(sp.agg, 0, 0), t1 = model.tax(sp.agg, d, e);
    tiles.unshift([sp.p.addr, pct(t1 / t0 - 1, 1), `${usd(t0)} → ${usd(t1)} a year (${dusd(t1 - t0) || 'no change'})`, 'prop']);
  }
  if (model.homes.n) {
    const t = model.typical, t0 = model.tax(t, 0, 0) / t.n, t1 = model.tax(t, d, e) / t.n;
    tiles.push(['Median-value home', pct(t1 / t0 - 1), `${usd(t0)} → ${usd(t1)} a year`]);
  }
  if (ctx.tenure) {
    const c = ctx.tenure.all(d, e).rent;
    tiles.push(['Rental homes', pct(c.plan / c.today - 1), `${usd(c.today / c.homes)} → ${usd(c.plan / c.homes)} a year per home`]);
  }
  for (const l of ctx.lenses) {
    if (!l.homes) continue;
    const t0 = model.tax(l.agg, 0, 0) / l.homes, t1 = model.tax(l.agg, d, e) / l.homes;
    tiles.push([l.name, pct(t1 / t0 - 1), `${usd(t0)} → ${usd(t1)} a year per home`]);
  }
  for (const g of ctx.groups) {
    if (!g.style.tile) continue;
    const c = model.change(g.agg, d, e);
    tiles.push([g.name, pct(c), `${word(c)} in total`]);
  }
  // Two columns on phones (the property tile takes both): a last tile alone on its row spans it.
  const cells = tiles.length + (sp ? 1 : 0);
  if (cells % 2) tiles[tiles.length - 1]![3] = 'wide';
  $('tiles').replaceChildren(...tiles.map(([l, v, s, c]) => el('div', { class: c ? `tile ${c}` : 'tile' }, el('div', { class: 'l' }, l), el('div', { class: 'v' }, v), el('div', { class: 'd' }, s))));
}

export function drawShift(ctx: Ctx): void {
  const { S, model } = ctx;
  const [d, e] = S.path[S.phase]!, when = S.phase === 0 ? 'today' : `phase ${S.phase}`;
  $('h-shift').textContent = S.phase === 0 ? 'Where the levy comes from today' : `How the levy shifts by ${when}`;
  const row = (label: Cell, a: Agg): Cell[] => {
    const t0 = model.tax(a, 0, 0), t1 = model.tax(a, d, e);
    return [label, count(a.n), share(a.land / a.value), musd(t0), share(t0 / model.levy), musd(t1), share(t1 / model.levy),
      (t1 - t0 < 0 ? '−' : t1 - t0 > 5e4 ? '+' : '') + musd(Math.abs(t1 - t0)), pct(t1 / t0 - 1, 1)];
  };
  const rows = ctx.groups.map((g) => row([key(`var(${g.style.color})`), g.name], g.agg));
  if (model.homes.n) rows.push(row('All homes', model.homes));
  rows.push(row('Total', model.total));
  const extra = model.homes.n ? 2 : 1;
  const cap = when[0]!.toUpperCase() + when.slice(1);
  table('shift', ['Class', 'Parcels', 'Land share', 'Today', 'Share today', cap, S.phase === 0 ? 'Share' : `Share, ${when}`, 'Shift', 'Change'], rows,
    { cls: (i) => (i >= rows.length - extra ? 'total' : '') });
}

export function drawMethod(ctx: Ctx): void {
  const { model, data } = ctx;
  const t = model.typical, y = data.year;
  const g = (k: string) => ctx.group(k);
  const other = g('other'), sf = g('sf');
  const exempt = data.total - model.total.n;
  const items = [
    `Total raised is held at ${musd(model.levy)}, the sum of net bills on the ${y} ${ctx.place} tax roll, and re-spread over ${y} assessments of ${count(model.total.n)} taxable parcels. "Today" is that levy at one rate on every dollar of value. Actual bills also differ by school district, credits and special charges, which this model leaves out.`,
    'Each parcel pays rate × (land + building ÷ ratio), where the building is counted after the exemption. The exemption is the same dollar amount on every parcel of every class and any unused part is lost.',
    'Because the exemption is per parcel, each condo unit gets its own while a 100-unit apartment building gets one. Condos also carry little assessed land, so they see some of the largest cuts.',
    `The whole bill is treated as one tax. City, county, school and college levies are not modeled separately, and existing credits, exemptions and TIF districts are ignored. Tax-exempt property (${count(exempt)} parcels, including those with no assessed value) stays untaxed.`,
    ...(model.homes.n ? [`The median-value home is the average of ${count(t.n)} homes between the 45th and 55th percentile of value (${k$(model.typicalRange[0])} to ${k$(model.typicalRange[1])}): about ${k$(t.land / t.n)} of land and ${k$(t.improvements / t.n)} of building. Individual homes differ, mostly by how much of their value is land.`] : []),
    ...(sf && other ? [`At land only, single-family homes as a class pay ${pct(model.change(sf.agg, 1, 0))} and the median-value home pays ${pct(model.change(t, 1, 0))}. The gap has two causes: the median band includes some low-land condos, and mid-value single-family homes have lower land shares than both the cheapest and the most expensive ones. Vacant and other land pays ${pct(model.change(other.agg, 1, 0))}.`] : []),
    'Land share is only loosely tied to home value. Much of the lowest fifth\'s cut comes from condos, which are a large share of that group. Read the quintiles as a mix of home types.',
    'Classes come from the use_group column of the parcel table, which buckets assessor use codes. Commercial includes mixed-use buildings and manufacturing. Vacant & other includes parking lots, sites with no assessed building, farmland, and condo garage or storage units.',
    'Pick "A specific property" in Grid shows to shade the grid for one parcel\'s bill. A parcel is one tax bill, so a condo unit is its own property with its own exemption, and a building split across parcels is several. The bill is modeled the same way as every other: its land and building at the plan\'s rates, against today\'s one rate. A vacant lot has no building to discount or exempt, so it pays more under every plan; a condo unit with little land can pay less under every plan. Such a property has no no-change line on the grid.',
    'The map colors each property by the change in its modeled bill. Condo buildings are drawn as one shape, so they show the change for all their units together.',
    'Tax per sq ft of lot divides a property\'s modeled bill by its lot area: the largest lot_size among the parcels on the site, as in the fact_sites table. Condo units report no lot of their own, so a condo building\'s units share its lot. Areas shown zoomed out divide their total bill by the total lot area of their sites. The color scale steps through quantiles of today\'s and land-only values, and stays the same for every phase.',
    `The levy counts only parcels matched to the ${y} tax roll, because unmatched parcels can carry a stale bill (a split parcel repeats its parent's). A few roll parcels have no assessor record and are left out.`,
    'Census tracts and block groups are 2020 boundaries. The income and renter share in their tooltips are American Community Survey 5-year estimates for the whole area, with 90% margins of error; they describe everyone living there, not any one property. Block group margins are often wide, so prefer tracts for comparisons. Tax figures cover only the parcels inside the city.',
    ...(ctx.tenure ? [
      'Renters and homeowners are told apart by Wisconsin\'s lottery credit, which only an owner\'s primary residence can claim. It isn\'t published as a field; it is worked out from the gap between gross and net tax on each bill, which splits cleanly into bills with it and without it. It finds about 82% of the owner households the census counts, so owner homes are an undercount: some owners never claim it. This page uses it only in totals and never shows it for an address.',
      'Each home carries an equal share of its building\'s bill. A building of two or more homes with the credit counts as one owner home, and its other homes as rentals. Homes in mixed-use buildings, which are classed as commercial, are left out.',
      ...(ctx.medians ? [`Median-income homeowners and renters are picked by area, since no household's income is known. They are the single-family and condo homes with the credit in census tracts where owners' median income is within ${Math.round(MEDIAN_BAND * 100)}% of the city's (${usd(ctx.medians.owner)}), and the rental homes in tracts where renters' median income is that close to the city's (${usd(ctx.medians.renter)}).`,
      'Figures by householder age and race are estimates. Each group gets the average change for owner or rental homes in the block groups where it lives, weighted by how many of its households live there. That assumes the group is spread evenly over the block group\'s homes, so real differences between groups are probably larger than shown.'] : []),
      'The groups under "By area demographics" describe areas, not the people in a given home. Students lower incomes and raise poverty near the university.',
    ] : []),
    'This is a snapshot. It assumes values, buildings and behavior stay the same. Home value is only a rough stand-in for income or wealth.',
    'Wisconsin\'s constitution requires uniform property taxation, so a split rate would likely need a change in state law or the constitution. This page explores design, not legal authority.',
    `Source: Strong Towns Madison lakehouse (${ctx.place} assessor and tax roll), the fact_parcels table for ${y}.`,
  ];
  $('method').replaceChildren(...items.map((x) => el('li', {}, x)));
}
