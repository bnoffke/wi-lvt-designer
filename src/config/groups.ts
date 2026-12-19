// Display settings for fact_parcels.use_group values. Groups come from the data;
// a value not listed here (e.g. class-level groups for other municipalities)
// still works, with a fallback color and default flags.

export interface GroupStyle {
  key: string;
  /** Plural display name. */
  name: string;
  /** Counts toward homes (typical home, quintiles). */
  home: boolean;
  /** Shown as a headline tile and as a line in the change chart. */
  tile: boolean;
  line: boolean;
  /** Stack order in "who pays", bottom first. */
  stack: number;
  /** CSS custom property holding its color. */
  color: string;
}

export const GROUP_STYLES: Record<string, GroupStyle> = {
  'Single-family': { key: 'sf', name: 'Single-family', home: true, tile: true, line: true, stack: 2, color: '--g-sf' },
  Condo: { key: 'condo', name: 'Condos', home: true, tile: true, line: false, stack: 0, color: '--g-condo' },
  '2-3 unit': { key: 'small', name: '2–3 unit homes', home: true, tile: false, line: false, stack: 1, color: '--g-small' },
  Apartment: { key: 'apt', name: 'Apartments', home: false, tile: true, line: true, stack: 3, color: '--g-apt' },
  Commercial: { key: 'com', name: 'Commercial', home: false, tile: true, line: true, stack: 4, color: '--g-com' },
  'Vacant & other': { key: 'other', name: 'Vacant & other', home: false, tile: false, line: false, stack: 9, color: '--g-other' },
};

const FALLBACK = ['--g-x1', '--g-x2', '--g-x3', '--g-x4'];

export function styleFor(label: string, i: number): GroupStyle {
  return GROUP_STYLES[label] ?? {
    key: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: label, home: label === 'Residential', tile: true, line: false, stack: 5 + i,
    color: FALLBACK[i % FALLBACK.length]!,
  };
}

/** Labels in a stable order: known groups first (in GROUP_STYLES order), then the rest alphabetically. */
export function orderLabels(labels: Iterable<string>): string[] {
  const known = Object.keys(GROUP_STYLES);
  return [...new Set(labels)].sort((a, b) => {
    const ia = known.indexOf(a), ib = known.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });
}
