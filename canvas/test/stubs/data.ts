// The rows and drawings of a clip in a test. The engine makes this module for a real scene.
const table = (columns: string[], ...rows: (string | number)[][]) =>
  Object.defineProperties(
    rows.map((row) => Object.fromEntries(row.map((value, n) => [columns[n]!, value]))),
    {
      columns: {
        value: columns.map((name, n) => ({
          name,
          type: typeof rows[0]![n] === 'number' ? 'number' : 'text',
        })),
      },
    },
  );

export const tables: Record<string, unknown> = {
  'days.csv': table(['month', 'days'], ['January', 14], ['April', 16], ['July', 15]),
  'after.csv': table(['month', 'days'], ['January', 4], ['April', 2], ['July', 1]),
  'weeks.csv': table(['week', 'visits'], [1, 100], [2, 120], [3, 90]),
  'state.csv': table(['step', 'state', 'days'], ['Ask', 'Open', 2], ['Approve', 'Open', 9]),
  'done.csv': table(['step', 'state', 'days'], ['Ask', 'Done', 1]),
  'cost.csv': table(
    ['year', 'North', 'South'],
    ['2025', 120_000, 90_000],
    ['2026', 180_000, 70_000],
  ),
};

const small = tables['weeks.csv'] as object[] & { columns: object[] };
/** Percentages below 2, as a CSV file has them, and shares, as a workbook has them. */
tables['percent.csv'] = Object.defineProperties(
  [
    { year: 'a', rate: 0.5 },
    { year: 'b', rate: 1.2 },
  ],
  {
    columns: {
      value: [
        { name: 'year', type: 'text' },
        { name: 'rate', type: 'number', suffix: '%', decimals: 1 },
      ],
    },
  },
);
tables['gap.csv'] = Object.assign([
  { month: 'Jan', n: 90 },
  { month: 'Feb', n: null },
  { month: 'Mar', n: 100 },
]);
tables['full.csv'] = Object.assign([
  { month: 'Jan', n: 90 },
  { month: 'Feb', n: 95 },
  { month: 'Mar', n: 100 },
]);
tables['decimals.csv'] = Object.defineProperties([{ region: 'North', a: 12, b: 12.5 }], {
  columns: {
    value: [
      { name: 'region', type: 'text' },
      { name: 'a', type: 'number', decimals: 0 },
      { name: 'b', type: 'number', decimals: 1 },
    ],
  },
});
tables['longer.csv'] = Object.assign([
  { month: 'Jan', n: 90 },
  { month: 'Feb', n: 95 },
  { month: 'Mar', n: 100 },
  { month: 'Apr', n: 100 },
]);
tables['money.csv'] = Object.assign([{ revenue: 120, cost: 80 }]);
tables['years.csv'] = Object.defineProperties(
  small.map((_, n) => ({ year: 2024 + n, sales: 120 + n })),
  {
    columns: {
      value: [
        { name: 'year', type: 'text' },
        { name: 'sales', type: 'number', prefix: '$' },
      ],
    },
  },
);

export const drawings: Record<string, unknown> = {
  'flow.svg': {
    box: [0, 0, 400, 100],
    parts: [
      { id: 'ask', turn: 0, joins: false, box: [0, 0, 100, 100] },
      { id: 'join', turn: 0.5, joins: true, box: [100, 40, 200, 20] },
      { id: 'give', turn: 1, joins: false, box: [300, 0, 100, 100] },
    ],
    shapes: [
      { tag: 'g', part: 0, inside: [{ tag: 'text', props: { x: '10' }, inside: ['Ask'] }] },
      { tag: 'g', part: 2, inside: [{ tag: 'text', props: { x: '310' }, inside: ['Give'] }] },
      { tag: 'defs', inside: [{ tag: 'g', props: { id: 'box' } }] },
      { tag: 'use', props: { href: '#box', fill: "url('#g')" } },
    ],
  },
  'lines.svg': {
    box: [0, 0, 400, 100],
    parts: [
      { id: 'a', turn: 0, joins: false, box: [0, 0, 100, 100] },
      { id: 'a-b', turn: 0.5, joins: true, box: [100, 50, 200, 0] },
      { id: 'b', turn: 1, joins: false, box: [300, 0, 100, 100] },
    ],
    shapes: [
      { tag: 'rect', part: 0 },
      {
        tag: 'path',
        part: 1,
        props: { d: 'M100 50H300' },
        line: [
          [100, 50],
          [300, 50],
        ],
      },
      { tag: 'rect', part: 2 },
    ],
  },
};
