import { describe, expect, it, test } from 'vitest';
import { cellsOf, columnEdits, named, onto, pasted, renamed, type RowsRead } from '../src/rows';
import type { Element } from '../src/studio';

const rows = (...names: string[]): RowsRead => ({
  text: names.join(),
  columns: [
    { name: 'month', type: 'text' },
    { name: 'days', type: 'number' },
  ],
  cells: names.map((name) => [name, '1']),
  source: null,
});
const was = rows('January', 'April', 'July');
const set = (row: number, column = 1) => [{ op: 'set' as const, row, column, text: '9' }];

test('a change finds its row after others have changed the rows', () => {
  expect(onto(set(2), was, rows('April', 'July'))).toEqual(set(1));
  expect(onto(set(2), was, rows('May', 'January', 'April', 'July'))).toEqual(set(3));
  // The row got another name just before.
  expect(onto(set(2), was, rows('January', 'April', 'August'))).toEqual(set(2));
  expect(onto([{ op: 'removeRow', row: 0 }], was, rows('April', 'July'))).toBeNull();
  expect(onto(set(1), was, rows('January', 'May', 'June'))).toBeNull();
  expect(onto(set(1), rows('A', 'A'), rows('A'))).toBeNull();
  const other = { ...was, columns: [was.columns[1]!, was.columns[0]!] };
  expect(onto(set(1), was, other)).toEqual(set(1, 0));
});

test('a scene has the rows that its code names', () => {
  const files = { 'data/days.csv': 'a', 'data/holidays.csv': 'b' };
  expect(named('<BarChart rows="days.csv" />', files)).toEqual({ 'data/days.csv': 'a' });
});

describe('a pasted table', () => {
  const read = {
    columns: [
      { name: 'month', type: 'text' as const },
      { name: 'days', type: 'number' as const },
    ],
    cells: [
      ['July', '14'],
      ['August', '16'],
    ],
  };
  it('is told from words', () => {
    expect(cellsOf('Hello, world')).toEqual([['Hello, world']]);
    expect(cellsOf('month,amount\nJanuary,"1,200"\nMay,900')).toEqual([
      ['month', 'amount'],
      ['January', '1,200'],
      ['May', '900'],
    ]);
    expect(cellsOf('a,1\nb,2\n')).toEqual([
      ['a', '1'],
      ['b', '2'],
    ]);
    // Large numbers are not two cells each, when it is clear that they are large numbers.
    expect(cellsOf('1,234\n5,678', true)).toEqual([['1,234'], ['5,678']]);
    expect(cellsOf('120,340\n150,360')).toEqual([
      ['120', '340'],
      ['150', '360'],
    ]);
    expect(cellsOf('$1,234.50\n$5,678')).toHaveLength(2);
    expect(cellsOf('One, two\nand three')).toEqual([['One, two'], ['and three']]);
    expect(cellsOf('"a\nb"\t2')).toEqual([['a\nb', '2']]);
  });
  it('fills the cells from where it goes, and makes room', () => {
    expect(pasted(read, 1, 1, [['1', '2'], ['3']])).toBe(
      'month,days,\nJuly,14,\nAugust,1,2\n,3,\n',
    );
  });
  it('takes the place of all rows when it has names', () => {
    const given = cellsOf('City\tVisits\nOslo\t1,200');
    expect(pasted(read, 0, 0, given)).toBe('City,Visits\nOslo,"1,200"\n');
    expect(pasted(read, 1, 0, given)).toContain('July,14\nCity,Visits\nOslo');
  });

  it('keeps charts on their columns', () => {
    const chart = (props: Element['props']) => ({ id: 'c', name: 'BarChart', props }) as Element;
    const names = renamed(['month', 'days', 'cost'], ['Region', 'Revenue']);
    expect([...names]).toEqual([
      ['month', 'Region'],
      ['days', 'Revenue'],
      ['cost', null],
    ]);
    // One that only moved is not another one's new name.
    expect([...renamed(['month', 'days'], ['days', 'cost'])]).toEqual([['month', null]]);
    const element = chart({
      rows: { value: 'a.csv' },
      label: { value: 'month' },
      value: { value: ['days', 'cost'] },
      states: { value: [{ value: 'cost' }, { rows: 'b.csv', value: 'cost' }] },
    });
    expect(columnEdits([element], 'a.csv', names)).toEqual([
      { op: 'setProp', id: 'c', name: 'label', value: 'Region' },
      { op: 'setProp', id: 'c', name: 'value', value: ['Revenue'] },
      { op: 'setProp', id: 'c', name: 'states', value: [{}, { rows: 'b.csv', value: 'cost' }] },
    ]);
    expect(columnEdits([element], 'other.csv', names)).toEqual([]);
  });
});
