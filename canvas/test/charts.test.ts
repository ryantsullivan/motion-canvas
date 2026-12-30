import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MomentContext } from '@motion';
import { build } from 'vite';
import { expect, test, vi } from 'vitest';
import * as charts from '../charts/index';
import { broken, ticks, turned, writer } from '../charts/rows';

const { AreaChart, BarChart, CountUp, DataTable, Diagram, Donut } = charts;
const { LineChart, ValueStrip, Waterfall } = charts;

/** A chart at a time, whose parts arrive at 1, 2 and 3 s and which changes its state from 5 to 6 s. */
function drawn<Props extends object>(
  chart: FunctionComponent<Props>,
  props: Props,
  time: number,
  track: object = {},
) {
  const timeline = {
    version: 1 as const,
    tracks: {
      c: {
        enter: { at: 1, dur: 0.5, preset: 'build', stagger: 1 },
        '--state': [
          [5, 0],
          [6, 1],
        ],
        ...track,
      },
    },
  };
  const moment = { time, length: 8, width: 1920, height: 1080, timeline, kit: {}, onRead() {} };
  return renderToStaticMarkup(
    createElement(
      MomentContext,
      { value: moment as never },
      createElement(chart, { 'data-dc-id': 'c', ...props }),
    ),
  );
}
const words = (markup: string) =>
  [...markup.matchAll(/>([^<>]+)</g)].map(([, text]) => text!.trim()).filter(Boolean);

test('the file that the engine has is made from this code', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  // Otherwise React's code for development goes in.
  vi.stubEnv('NODE_ENV', 'production');
  const made = await build({
    root,
    configFile: `${root}/vite.charts.config.ts`,
    build: { write: false },
  });
  const [{ output }] = made as unknown as [{ output: { code: string }[] }];
  vi.unstubAllEnvs();
  const file = readFileSync(`${root}/../crates/motion-canvas/js/charts.js`, 'utf8');
  // When this fails, run `pnpm charts`.
  expect(output[0]!.code === file.replaceAll('\r\n', '\n')).toBe(true);
}, 20_000);

test('every chart shows what the rows have, and nothing before its time', () => {
  const rows = 'days.csv';
  for (const chart of [BarChart, LineChart, AreaChart, Waterfall, Donut, DataTable, ValueStrip]) {
    const kind = chart as FunctionComponent<{ rows: string }>;
    const all = words(drawn(kind, { rows }, 4.5)).join(' ');
    expect(all, chart.name).toMatch(/January/);
    expect(all, chart.name).toMatch(/July/);
    const before = drawn(kind, { rows }, 0.5).replace(/<g opacity="0">.*?<\/g>/g, '');
    expect(words(before).join(' '), chart.name).not.toMatch(/14|16/);
    expect(drawn(kind, { rows }, 2.2), chart.name).not.toMatch(/NaN|undefined|Infinity/);
  }
});

test('bars come one after the other, and change to another state', () => {
  const states = [{ rows: 'days.csv' }, { rows: 'after.csv' }];
  const at = (time: number) => words(drawn(BarChart, { states }, time));
  expect(at(1.9)).toContain('14');
  expect(at(1.9)).not.toContain('16');
  expect(at(4.9)).toEqual(expect.arrayContaining(['14', '16', '15']));
  expect(at(5.5)).toEqual(expect.arrayContaining(['9', '8']));
  expect(at(7)).toEqual(expect.arrayContaining(['4', '2', '1']));
});

test('one number counts up to its row, or to all of them', () => {
  const at = (row: string, time: number) =>
    words(drawn(CountUp, { rows: 'days.csv', row, after: ' days' }, time)).join('');
  expect(at('April', 4)).toBe('16 days');
  expect(at('total', 4)).toBe('45 days');
  expect(() => at('May', 4)).toThrow('The rows have no row "May".');
});

test('a diagram comes part by part', () => {
  const at = (time: number) => words(drawn(Diagram, { of: 'flow.svg' }, time));
  expect(at(1.7)).toEqual(['Ask']);
  expect(at(4)).toEqual(['Ask', 'Give']);
  expect(() => drawn(Diagram, { of: 'none.svg' }, 1)).toThrow('none.svg');
});

test('what is missing is said in words', () => {
  const chart = (props: object) => () => drawn(BarChart, props, 1);
  expect(chart({})).toThrow('A chart needs `rows`');
  expect(chart({ rows: 'gone.csv' })).toThrow('There are no rows "gone.csv"');
  expect(chart({ rows: 'days.csv', value: 'cost' })).toThrow('They have "month", "days"');
});

test('numbers are written the way their file has them', () => {
  expect(writer({ prefix: '$' }, [1200, 950])(1200)).toBe('$1,200');
  expect(writer({ prefix: '$' }, [1_200_000, 950_000])(950_000)).toBe('$0.95M');
  expect(writer({ suffix: '%', times: 100 }, [0.25, 0.5])(0.25)).toBe('25%');
  expect(writer({}, [1.5, 2])(2)).toBe('2.0');
  expect(writer({}, [-3])(-3)).toBe('−3');
  expect(writer({}, [-3])(-0.2)).toBe('0');
});

test('rows are turned, axes are round and long names break', () => {
  const years = turned('cost.csv', 'region');
  expect([...years]).toEqual([
    { region: 'North', 2025: 120_000, 2026: 180_000 },
    { region: 'South', 2025: 90_000, 2026: 70_000 },
  ]);
  expect(ticks(0, 47, 5)).toEqual([0, 10, 20, 30, 40, 50]);
  expect(ticks(3, 3, 4).every(Number.isFinite)).toBe(true);
  expect(broken('Waiting for a manager to approve', 200, 20)).toHaveLength(2);
});

test('names that are numbers are not taken for the values', () => {
  const rows = 'weeks.csv';
  expect(words(drawn(BarChart, { rows }, 4.5))).toEqual(expect.arrayContaining(['100', '120']));
  expect(words(drawn(CountUp, { rows, row: '2' }, 4.5)).join('')).toBe('120');
  expect(words(drawn(CountUp, { rows, row: 1 }, 4.5)).join('')).toBe('120');
  // A year is written as one.
  const table = drawn(DataTable, { rows: 'years.csv', pick: '2025' }, 4.5);
  expect(words(table)).toEqual(expect.arrayContaining(['2025', '$121']));
  expect(table).toContain('fill="#accent"');
});

test('the scale beside a chart is written like its numbers', () => {
  const all = words(drawn(LineChart, { rows: 'percent.csv' }, 4.5));
  expect(all).toEqual(expect.arrayContaining(['1.2%', '0.5%']));
  expect(all.join(' ')).not.toMatch(/50%|100%/);
  expect([...turned('years.csv')][0]).toBeTruthy();
  expect(turned('percent.csv').columns![1]).toMatchObject({ suffix: '%', name: 'a' });
});

test('a table changes all of its words, and its rows', () => {
  const states = [{ rows: 'state.csv' }, { rows: 'done.csv' }];
  const at = (time: number) => words(drawn(DataTable, { states }, time));
  expect(at(4.9)).toEqual(expect.arrayContaining(['Approve', 'Open', '2', '9']));
  expect(at(7)).toEqual(['step', 'state', 'days', 'Ask', 'Done', '1']);
});

test('the total of a donut only goes up', () => {
  const total = (time: number) =>
    Number(words(drawn(Donut, { rows: 'days.csv', middle: 'total' }, time)).at(0) ?? 0);
  const all = [1.1, 1.5, 2.1, 2.5, 2.9, 3.05, 3.2, 3.6].map(total);
  expect(all).toEqual([...all].sort((a, b) => a - b));
  expect(all.at(-1)).toBe(45);
});

test('the timeline moves the highlight of every chart', () => {
  const picked = { '--pick': [[0, 'April']] };
  for (const chart of [BarChart, DataTable, ValueStrip, Donut]) {
    const kind = chart as FunctionComponent<{ rows: string }>;
    const rows = 'days.csv';
    expect(drawn(kind, { rows }, 4.5, picked), chart.name).not.toBe(drawn(kind, { rows }, 4.5));
  }
  const of = 'flow.svg';
  expect(drawn(Diagram, { of }, 4.5, { '--pick': [[0, 'ask']] })).toContain('opacity="0.3"');
});

test('what a diagram uses of itself keeps its name', () => {
  const markup = drawn(Diagram, { of: 'flow.svg' }, 4.5);
  expect(markup).toContain('id="c-box"');
  expect(markup).toContain('href="#c-box"');
  expect(markup).toMatch(/url\((&#x27;|')#c-g/);
});

test('a number that one state lacks stays on the chart', () => {
  const states = [{ rows: 'gap.csv' }, { rows: 'full.csv' }];
  const markup = drawn(LineChart, { states }, 5.1);
  const heights = [...markup.matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map(([, y]) => Number(y));
  expect(heights.length).toBeGreaterThan(2);
  expect(Math.max(...heights)).toBeLessThan(960);
  expect(turned('decimals.csv').columns![1]!.decimals).toBe(1);
});

test('the columns of a table stay where they are while it changes', () => {
  const states = [{ rows: 'state.csv' }, { rows: 'done.csv' }];
  const places = (time: number) =>
    [...drawn(DataTable, { states }, time).matchAll(/<text x="([\d.]+)"/g)]
      .slice(0, 3)
      .map(([, x]) => x);
  expect(places(5.4)).toEqual(places(5.6));
});

test('a row that comes in grows, and does not jump', () => {
  const states = [{ rows: 'full.csv' }, { rows: 'longer.csv' }];
  const last = (time: number) =>
    Number([...drawn(LineChart, { states }, time).matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].at(-1)![1]);
  expect(last(5.05)).toBeGreaterThan(last(5.9) + 100);
  for (const time of [5.01, 5.5]) expect(last(time)).toBeLessThan(960);
});

test('the same row counts the same number however it is written', () => {
  const all = { 1: '120', 2: '120', '-1': '90', last: '90', total: '310' };
  const weeks = (row: string | number) =>
    words(drawn(CountUp, { rows: 'weeks.csv', row }, 4.5)).join('');
  expect(weeks(1)).toBe(all[1]);
  expect(weeks('2')).toBe(all[2]);
  for (const row of [-1, 'last', 'total'] as const) expect(weeks(row)).toBe(all[row]);
  for (const row of [0, -1, 'last', 'total'])
    expect(words(drawn(CountUp, { rows: 'money.csv', row }, 4.5)).join('')).toBe('120');
});

test('a number among words is written as the workbook has it', () => {
  const rows = Object.assign(
    [
      { code: 'A-17' },
      { code: 10234 },
      { code: 12500 },
      { code: 2024 },
      { code: 2025 },
      { code: -0.4 },
    ],
    {
      columns: [{ name: 'code', type: 'text' as const }],
      formats: [
        null,
        { code: { decimals: 0, plain: true } },
        { code: { decimals: 0 } },
        null,
        { code: {} },
        { code: { decimals: 0, plain: true } },
      ],
    },
  );
  const all = words(drawn(DataTable, { rows }, 7));
  expect(all).toEqual(expect.arrayContaining(['10234', '12,500', '2024', '2025', '0']));
});

/** Rows of a name and a number. */
const list = (...rows: [string, number][]) => rows.map(([name, n]) => ({ name, n }));
/** The left, the right and the height of every bar. */
const barsOf = (markup: string) =>
  [...markup.matchAll(/<path d="M([\d.]+) ([\d.]+)V([\d.]+)Q.*?H([\d.]+)Q([\d.]+) /g)].map(
    ([, left, base, , , right]) => ({ left: Number(left), right: Number(right), base }),
  );

test('a series that a state lacks goes without a jump, and never over another bar', () => {
  const both = list(['A', 4], ['B', 5]).map((row) => ({ ...row, m: row.n + 1 }));
  const props = { rows: both, states: [{ value: ['n', 'm'] }, { value: 'n' }], width: 900 };
  const at = (time: number) => barsOf(drawn(BarChart, props, time));
  expect(at(4.9)).toHaveLength(4);
  expect(at(7)).toHaveLength(2);
  for (const time of [5.2, 5.49, 5.51, 5.8]) {
    const all = at(time).sort((a, b) => a.left - b.left);
    expect(all).toHaveLength(4);
    all.slice(1).forEach((bar, n) => expect(bar.left).toBeGreaterThanOrEqual(all[n]!.right));
  }
  const [before, after] = [at(5.49)[0]!, at(5.51)[0]!];
  expect(Math.abs(after.right - after.left - (before.right - before.left))).toBeLessThan(10);
});

test('the steps between totals have the same scale in every state', () => {
  const states = [
    { rows: list(['Start', 10], ['A', 5], ['B', 5], ['End', 20]) },
    { rows: list(['Start', 10], ['A', 10], ['End', 20]) },
  ];
  const tops = (props: object) =>
    [...drawn(Waterfall, { totals: ['Start', 'End'], ...props }, 4.9).matchAll(/V([\d.]+)Q/g)]
      .map(([, top]) => top)
      .slice(0, 2);
  expect(tops({ states })).toEqual(tops({ rows: states[0]!.rows }));
});

test('a strip shows no number that the state does not have', () => {
  const states = [{ rows: list(['A', 11], ['B', 22], ['C', 33]) }, { rows: list(['A', 11]) }];
  expect(words(drawn(ValueStrip, { states }, 4.9))).toContain('33');
  expect(words(drawn(ValueStrip, { states }, 7))).toEqual(['11', 'A']);
  const other = { states: [...states].reverse() };
  expect(words(drawn(ValueStrip, other, 4.9))).toEqual(['11', 'A']);
});

test('a donut changes to other parts, and each part keeps its color', () => {
  const four = (names: string) => ({
    rows: list(...[...names].map((n) => [n, 5] as [string, number])),
  });
  const fills = (states: object[], time: number) =>
    [...drawn(Donut, { states }, time).matchAll(/<rect[^>]*fill="([^"]+)"/g)].map(
      ([, fill]) => fill,
    );
  const others = [four('ABCD'), four('EFGH')];
  expect(fills(others, 5.5)).toHaveLength(8);
  expect(new Set(fills(others, 7)).size).toBe(new Set(fills(others, 4.9)).size);
  const fewer = [four('ABC'), four('BC')];
  expect(fills(fewer, 7)).toEqual(fills(fewer, 5.9).slice(1));
  expect(() => fills([four('ABCDEFG')], 4)).toThrow('at most 6 parts');
});

test('a connector that steps back does so while it draws', () => {
  const at = (time: number) => drawn(Diagram, { of: 'lines.svg', pick: 'b' }, time);
  expect(at(1.6)).toMatch(/<polyline[^>]*opacity="0.3"/);
  expect(at(4)).toContain('opacity="0.3"');
});

test('from several series to one, nothing is said twice and no line leaves at once', () => {
  const rows = list(['A', 40], ['B', 50]).map((row) => ({ ...row, m: row.n - 9 }));
  const props = { rows, states: [{ value: ['n', 'm'] }, { value: 'n' }] };
  const stacked = words(drawn(BarChart, { ...props, stacked: true }, 7));
  expect(stacked.filter((word) => word === '40')).toHaveLength(1);
  const lines = (time: number) => drawn(LineChart, props, time);
  const drawnLines = (time: number) => lines(time).match(/fill="none"/g)!.length;
  expect([4.9, 5.4, 5.6, 7].map(drawnLines)).toEqual([2, 2, 2, 1]);
  // The names are at the ends of the lines, so there is never a legend above them.
  for (const time of [4.9, 5.4, 5.6, 7]) expect(lines(time)).not.toContain('<rect');
});

test('lines keep their place as a series leaves, and none has its name twice', () => {
  const rows = [
    { name: 'A', web: 9, 'on a telephone': 5 },
    { name: 'B', web: 8, 'on a telephone': 6 },
  ];
  const states = [{ value: ['web', 'on a telephone'] }, { value: 'on a telephone' }];
  const at = (time: number) => drawn(LineChart, { rows, states }, time);
  const right = (time: number) => /<line x1="[\d.]+" x2="([\d.]+)"/.exec(at(time))![1];
  expect(new Set([4.9, 5.1, 5.9, 7].map(right)).size).toBe(1);
  for (const time of [4.9, 5.4, 5.6, 7])
    expect(words(at(time)).filter((word) => word === 'on a telephone')).toHaveLength(1);
});

test('the total of a stack below 0 is under it, however many series there are', () => {
  const rows = [{ name: 'A', n: -40, m: -20 }];
  const states = [{ value: ['n', 'm'] }, { value: 'n' }];
  const totals = [4.9, 5.5, 5.99, 7].map((time) => {
    const markup = drawn(BarChart, { rows, states, stacked: true }, time);
    return Number(/y="([\d.]+)" font-size="43.2"/.exec(markup)![1]);
  });
  expect(totals).toEqual([...totals].sort((a, b) => b - a));
  expect(totals[2]! - totals[3]!).toBeLessThan(10);
});

test('the total of a stack does not leap as it goes below 0', () => {
  const states = [
    { rows: [{ name: 'A', n: 60, m: -40 }] },
    { rows: [{ name: 'A', n: 40, m: -60 }] },
  ];
  const props = { states, value: ['n', 'm'], stacked: true };
  for (const direction of ['up', 'across'] as const) {
    const at = (time: number) => {
      const markup = drawn(BarChart, { ...props, direction }, time);
      const totals = [...markup.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-weight="600"/g)];
      return Number(totals.at(-1)![direction === 'up' ? 2 : 1]);
    };
    expect(Math.abs(at(5.499) - at(5.501))).toBeLessThan(20);
  }
});
