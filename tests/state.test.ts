import { describe, expect, it } from 'vitest';
import { tractLabel } from '../src/config/overlays';
import { DEFAULT_PATH, MAX_PHASES, readHash, writeHash } from '../src/state';

const LENSES = ['typ', 'sf', 'apt'];

describe('URL hash', () => {
  it('opens on the default path, at its last phase', () => {
    const S = readHash('', LENSES);
    expect(S.path).toEqual([[0, 0], [0.5, 50000], [0.75, 150000]]);
    expect(S.phase).toBe(2);
    expect(S.lens).toBe('typ');
    expect(writeHash(S)).toBe('#lens=typ&pts=50000.50000_75000.150000&ph=2');
    S.path[1]![0] = 0.9; // editing the page's path must not change the default
    expect(DEFAULT_PATH[1]).toEqual([0.5, 50000]);
  });

  it('keeps a cleared path cleared', () => {
    const S = readHash('#lens=typ&pts=', LENSES);
    expect(S.path).toEqual([[0, 0]]);
    expect(S.phase).toBe(0);
    expect(writeHash(S)).toBe('#lens=typ&pts=');
  });

  it('round-trips phases, the selected phase, unit and site', () => {
    const S = readHash('#lens=apt&pts=20000.60000_50000.40000_100000.0&ph=2&u=usd&sel=abc%2F1', LENSES);
    expect(S.path).toEqual([[0, 0], [0.2, 60000], [0.5, 40000], [1, 0]]);
    expect(S.phase).toBe(2);
    expect(S.unit).toBe('usd');
    expect(S.sel).toBe('abc/1');
    expect(writeHash(S)).toBe('#lens=apt&pts=20000.60000_50000.40000_100000.0&ph=2&u=usd&sel=abc%2F1');
  });

  it('round-trips the neighborhood measure, housing type and census areas', () => {
    const S = readHash('#lens=typ&pts=&tm=poc&th=2%20units&tg=tracts', LENSES);
    expect([S.measure, S.htype, S.geo]).toEqual(['poc', '2 units', 'tracts']);
    expect(writeHash(S)).toBe('#lens=typ&pts=&tm=poc&th=2%20units&tg=tracts');
    const T = readHash('#lens=typ&pts=&tm=x&th=castle&tg=x', LENSES);
    expect([T.measure, T.htype, T.geo]).toEqual(['income', '', 'block_groups']);
    expect(writeHash(T)).toBe('#lens=typ&pts=');
  });

  it('round-trips the map overlay, defaulting to area plans', () => {
    expect(readHash('#lens=typ', LENSES).overlay).toBe('area_plans');
    expect(readHash('#lens=typ&o=bogus', LENSES).overlay).toBe('area_plans');
    for (const o of ['alder_districts', 'tracts', 'block_groups', 'parcels']) {
      const S = readHash(`#lens=typ&pts=&o=${o}`, LENSES);
      expect(S.overlay).toBe(o);
      expect(writeHash(S)).toBe(`#lens=typ&pts=&o=${o}`);
    }
  });

  it('round-trips the property lens and its parcel id', () => {
    const S = readHash('#lens=prop&pid=071027410035&pts=100000.0', LENSES);
    expect(S.lens).toBe('prop');
    expect(S.prop).toBe('071027410035');
    expect(writeHash(S)).toBe('#lens=prop&pid=071027410035&pts=100000.0&ph=1');
  });

  it('writes the parcel id only while the property lens is shown', () => {
    const S = readHash('#lens=prop&pid=0710&pts=', LENSES);
    S.lens = 'sf';
    expect(writeHash(S)).toBe('#lens=sf&pts=');
    expect(readHash('#lens=prop', LENSES).prop).toBeNull();
  });

  it('clamps bad values and defaults the phase to the last', () => {
    const S = readHash('#lens=nope&pts=150000.999999_-5.-10', LENSES);
    expect(S.lens).toBe('typ');
    expect(S.path).toEqual([[0, 0], [1, 300000], [0, 0]]);
    expect(S.phase).toBe(2);
  });

  it('ignores malformed points', () => {
    expect(readHash('#pts=abc_1.2.3', LENSES).path).toEqual([[0, 0]]);
  });

  it('caps the number of phases', () => {
    const pts = Array.from({ length: MAX_PHASES + 5 }, (_, i) => `${i * 1000}.0`).join('_');
    expect(readHash(`#pts=${pts}`, LENSES).path.length).toBe(MAX_PHASES + 1);
  });

  it('opens links from the year-based page with their land-only end', () => {
    const S = readHash('#h=5&path=cushioned&lens=typ&y=2&pts=10000.0_20000.50000_30000.0_40000.0', LENSES);
    expect(S.path.length).toBe(6);
    expect(S.path[5]).toEqual([1, 0]);
  });
});

describe('tract labels', () => {
  it('reads the tract number out of a GEOID', () => {
    expect(tractLabel('55025001404')).toBe('Tract 14.04');
    expect(tractLabel('55025010600')).toBe('Tract 106');
  });
});
