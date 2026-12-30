import { describe, expect, it } from 'vitest';
import { colorsIn, colorsLacking, ownRows, renamed } from '../src/carrying';

describe('rows that are pasted into another clip', () => {
  it('keep apart, whatever names the clip and the paste have', () => {
    const { rows, names } = ownRows(
      { 'data/bars.csv': 'other' },
      { 'data/bars.csv': 'one', 'data/bars-2.csv': 'two' },
    );
    expect(rows).toEqual({ 'data/bars-3.csv': 'one', 'data/bars-2.csv': 'two' });
    expect(renamed('<A rows="bars.csv" /><B rows="bars-2.csv" />', names)).toBe(
      '<A rows="bars-3.csv" /><B rows="bars-2.csv" />',
    );
  });
  it('are renamed in one go', () => {
    const names = new Map([
      ['a.csv', 'b.csv'],
      ['b.csv', 'c.csv'],
    ]);
    expect(renamed(`'a.csv' "../data/b.csv"`, names)).toBe(`'b.csv' "../data/c.csv"`);
  });
});

describe('colors of its own that are pasted into another clip', () => {
  const own = { crust: '#b5682a', accent: '#c4572b', crustDark: '#5a3010' };
  it('are those that the code names', () => {
    expect(colorsIn('fill={color.crust}', own)).toEqual({ crust: '#b5682a' });
    expect(colorsIn('const { accent } = color', own)).toEqual({ accent: '#c4572b' });
  });
  it('take no name that the clip or its kit has', () => {
    const kit = { names: { color: { accent: '#0055ff' }, chart: ['#111111'] } } as never;
    const clip = (colors: Record<string, string>) => ({ clip: { colors } as never, kit });
    expect(colorsLacking(clip({}), { ...own, chart1: '#ffffff' })).toEqual({
      crust: '#b5682a',
      crustDark: '#5a3010',
    });
    expect(colorsLacking(clip({ crust: '#000000' }), own)).toEqual({ crustDark: '#5a3010' });
  });
});
