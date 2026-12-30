// Charts, their rows and diagrams on the canvas, against the real engine.
import type { Page } from '@playwright/test';
import { CLIP, expect, test, type Engine } from './engine';

const shown = (page: Page) =>
  page.frameLocator('iframe[title="Preview"]').locator('.scene[data-shown]');
const row = (page: Page, name: string) =>
  page.getByRole('grid', { name: 'Elements' }).getByRole('rowheader', { name, exact: true });
const cell = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const findings = (page: Page) => page.getByRole('group', { name: 'To check' });

const SCENE = `import { color } from '@kit';
export default function ByMonth() {
  return (
    <g>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={76} fill={color.text}>It took 15 days</text>
    </g>
  );
}
`;

/** Put a chart on the second scene, as Claude does, and open that. */
async function chart(page: Page, engine: Engine) {
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: SCENE,
    timeline: { version: 1, tracks: {} },
  });
  await engine.call('bind_data', {
    path: CLIP,
    file: 'days.csv',
    scene: 'by-month',
    chart: 'BarChart',
    props: { pick: 'October' },
  });
  await page.goto(engine.url);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await expect(shown(page).getByText('October')).toBeVisible();
}

test('a number changes in the grid, on the chart and in the file', async ({ page, engine }) => {
  await chart(page, engine);
  await row(page, 'Days').click();
  const july = cell(page, 'days, July');
  await expect(july).toHaveValue('15');
  await july.fill('27');
  await july.press('Enter');
  await expect(shown(page).getByText('27', { exact: true })).toBeVisible();
  await expect.poll(() => engine.file('data/days.csv')).toContain('July,27');

  // Another row, which gets its name and its number.
  await page.getByRole('button', { name: 'Add a row', exact: true }).click();
  const name = cell(page, 'month, row 5');
  await expect(name).toBeFocused();
  await name.fill('December');
  // From the last row, Enter goes to what adds another.
  await name.press('Enter');
  await expect(page.getByRole('button', { name: 'Add a row', exact: true })).toBeFocused();
  await expect(shown(page).getByText('December')).toBeVisible();
  await page.getByRole('button', { name: 'More for row 5' }).click();
  await page.getByRole('menuitem', { name: 'Delete row' }).click();
  await expect(shown(page).getByText('December')).toBeHidden();

  // All of it can be taken back. Changes that follow at once are one step, so their number varies.
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(july).toHaveValue('15', { timeout: 400 });
  }).toPass();
  await expect.poll(() => engine.file('data/days.csv')).toContain('July,15');
});

test('Tab goes from cell to cell, and the menu of a row has its keys', async ({ page, engine }) => {
  await chart(page, engine);
  await row(page, 'Days').click();
  await cell(page, 'month, row 1').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'month, row 2')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(cell(page, 'month, row 1')).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Delete row' })).toBeVisible();
});

test('what a chart points out and how it arrives', async ({ page, engine }) => {
  await chart(page, engine);
  // The numbers come back in place of the comments.
  await page.keyboard.press('Alt+c');
  await expect(page.getByRole('complementary', { name: 'Suggestions and comments' })).toBeVisible();
  await row(page, 'Days').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit numbers' }).click();
  await expect(cell(page, 'month, row 1')).toBeFocused();
  await page.getByRole('combobox', { name: 'Points out' }).selectOption({ label: 'April' });
  await expect.poll(() => engine.file('scenes/by-month.tsx')).toContain('pick="April"');
  await page.getByRole('combobox', { name: 'Points out' }).selectOption({ label: 'Nothing' });
  await expect.poll(() => engine.file('scenes/by-month.tsx')).not.toContain('pick=');
  await expect(page.getByRole('option', { name: 'Part by part' }).first()).toBeAttached();
  await expect(
    page.getByRole('textbox', { name: /each one after the one before by/ }),
  ).toBeVisible();
});

test('a number that no row has is told, and leads to where it is', async ({ page, engine }) => {
  await chart(page, engine);
  await expect(findings(page)).toBeHidden();
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    text: 'It took 21 days',
  });
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(0).click();
  await findings(page)
    .getByRole('button', { name: /says 21/ })
    .click();
  await expect(shown(page).getByText('It took 21 days')).toBeVisible();
  await expect(row(page, 'Title')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('group', { name: 'Check this' })).toContainText('says 21');

  // The same from its mark on the timeline.
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(0).click();
  await page
    .locator('.mc-whole')
    .getByRole('button', { name: /says 21/ })
    .click();
  await expect(shown(page).getByText('It took 21 days')).toBeVisible();
});

test('newer numbers of a workbook are taken when the person says so', async ({ page, engine }) => {
  const range = (days: number) =>
    JSON.stringify({
      format: 'sheet-range.v1',
      name: 'wait',
      columns: [
        { name: 'month', type: 'text', format: 'General' },
        { name: 'days', type: 'number', format: '0' },
      ],
      rows: [
        ['January', 14],
        ['October', days],
      ],
      source: { workbook: 'plan.sheet', range: 'Wait!A1:B3', hash: `h${days}` },
    });
  const workbook = '../../plan.sheet/publish/wait.json';
  engine.put(workbook, range(16));
  await chart(page, engine);
  await engine.call('bind_data', {
    path: CLIP,
    file: 'wait.json',
    from: 'plan.sheet/publish/wait.json',
    scene: 'by-month',
    element: 'days',
  });
  await row(page, 'Days').click();
  await expect(shown(page).getByText('16', { exact: true })).toBeVisible();
  engine.put(workbook, range(33));
  // The page looks again when the chart is picked.
  await row(page, 'Title').click();
  await row(page, 'Days').click();
  await expect(shown(page).getByText('16', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Update the numbers' }).click();
  await expect(shown(page).getByText('33', { exact: true })).toBeVisible();
  await expect(() => expect(engine.file('data/wait.json')).toContain('33')).toPass();
  await expect(page.getByRole('button', { name: 'Update the numbers' })).toBeHidden();
});

test('a diagram is drawn in the preview', async ({ page, engine }) => {
  await chart(page, engine);
  engine.put(
    'media/flow.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><g data-anchor="ask"><rect x="10" y="10" width="120" height="60" fill="#eee"/><text x="30" y="45">Ask</text></g></svg>',
  );
  await engine.call('place_diagram', { path: CLIP, scene: 'by-month', file: 'flow.svg' });
  await expect(shown(page).getByText('Ask', { exact: true })).toBeVisible();
  await expect(row(page, 'Flow')).toBeVisible();

  // Another file in its place shows at once.
  engine.put('../../docs/flow.svg', engine.file('media/flow.svg').replace('>Ask<', '>Request<'));
  await engine.call('place_diagram', {
    path: CLIP,
    scene: 'by-month',
    from: 'docs/flow.svg',
    replace: true,
  });
  await expect(shown(page).getByText('Request', { exact: true })).toBeVisible();
});

test('suggested numbers show on the chart, beside those that are there', async ({
  page,
  engine,
}) => {
  await chart(page, engine);
  await engine.call('bind_data', {
    path: CLIP,
    file: 'days.csv',
    set: [{ row: 'July', column: 'days', value: 27 }],
    mode: 'suggest',
    reason: 'The new count.',
  });
  await page.getByRole('button', { name: 'Show it' }).click();
  await expect(shown(page).getByText('27', { exact: true })).toBeVisible();
  await page.keyboard.press('Shift+B');
  const before = page.frameLocator('iframe[title="Before"]').locator('.scene[data-shown]');
  await expect(before.getByText('15', { exact: true })).toHaveCount(2);
  await expect(before.getByText('27', { exact: true })).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(() => engine.file('data/days.csv')).toContain('July,27');
  await expect(shown(page).getByText('27', { exact: true })).toBeVisible();
});

test('words that hardly stand out are told once the scene is drawn', async ({ page, engine }) => {
  // An engine that is not made for speed takes a while to draw every scene of the clip.
  test.setTimeout(90_000);
  await chart(page, engine);
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: SCENE.replace('fill={color.text}', 'fill={color.border}'),
    timeline: { version: 1, tracks: {} },
    mode: 'direct',
  });
  const told = findings(page).getByRole('button', { name: /hardly stands out/ });
  await expect(told).toBeVisible({ timeout: 40_000 });
  await told.click();
  await expect(row(page, 'Title')).toHaveAttribute('aria-selected', 'true');

  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: SCENE,
    timeline: { version: 1, tracks: {} },
    mode: 'direct',
  });
  await expect(findings(page)).toBeHidden();
});

test('a table is pasted into the rows, and a column gets another name', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await chart(page, engine);
  await row(page, 'Days').click();
  await cell(page, 'days, July').click();
  // What is pasted takes the place of what was only typed.
  await page.keyboard.type('77');
  await page.evaluate(() => navigator.clipboard.writeText('4\n5\n6'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => engine.file('data/days.csv')).toContain('July,4\nOctober,5\n,6\n');
  await expect(cell(page, 'days, July')).toBeFocused();

  await cell(page, 'Name of column 2').fill('Days open');
  await page.keyboard.press('Tab');
  await expect.poll(() => engine.file('data/days.csv')).toMatch(/^month,Days open\n/);
  await expect(cell(page, 'Days open, July')).toHaveValue('4');

  // One with names of its own takes the place of everything.
  await cell(page, 'month, row 1').click();
  await page.evaluate(() =>
    navigator.clipboard.writeText('City\tVisits\r\nOslo\t"1,200"\r\nRome\t900\r\n'),
  );
  await page.keyboard.press('ControlOrMeta+v');
  await expect
    .poll(() => engine.file('data/days.csv'))
    .toBe('City,Visits\nOslo,"1,200"\nRome,900\n');
  await expect(shown(page).getByText('Oslo')).toBeVisible();
});

test('a chart gets another kind and another color', async ({ page, engine }) => {
  await chart(page, engine);
  await row(page, 'Days').click();
  await page.getByRole('combobox', { name: 'Kind of chart' }).selectOption('LineChart');
  await expect.poll(() => engine.file('scenes/by-month.tsx')).toContain('<LineChart');
  await expect(shown(page).getByText('October')).toBeVisible();
  // It is still what is picked, with its rows and its timing.
  await expect(cell(page, 'days, July')).toBeVisible();
  await page.getByRole('button', { name: 'Color of the chart' }).click();
  await page.getByRole('radio', { name: 'Green', exact: true }).click();
  await expect
    .poll(() => engine.file('scenes/by-month.tsx'))
    .toMatch(/<LineChart[^>]*color=\{color\.success\}/);
});

test('a number that is right without a row is no longer asked about', async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    text: 'It took 77 days',
    mode: 'direct',
  });
  const right = page.getByRole('button', { name: 'It is right' });
  await expect(right.first()).toBeVisible();
  await right.first().click();
  await expect(right).toHaveCount(0);
  expect(JSON.parse(engine.file('clip.json')).knownNumbers).toEqual(['77']);
});
