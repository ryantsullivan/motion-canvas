import type { Page } from '@playwright/test';
import { CLIP, expect, test, type Engine } from './engine';

const scene = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const element = (page: Page, id: string) =>
  scene(page).locator(`.scene[data-shown] [data-dc-id="${id}"]`);
const code = (engine: Engine) => engine.file('scenes/by-month.tsx');
/** The opening tag of an element in the code. */
const tag = (engine: Engine, id: string) =>
  new RegExp(`<\\w+[^<]*?data-dc-id="${id}"[\\s\\S]*?>\\n`)
    .exec(code(engine))?.[0]
    .replace(/\s+/g, ' ');

test.beforeEach(async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await expect(element(page, 'title')).toBeVisible();
  // Once the page knows where things are.
  await page.locator('#mc-frame').hover({ position: { x: 100, y: 65 } });
  await expect(page.locator('.mc-outline')).toHaveCount(1);
});

/** How many pixels of the screen one of the clip is. */
const scaleOf = async (page: Page) => (await page.locator('#mc-frame').boundingBox())!.width / 1920;

async function pull(page: Page, from: [number, number], by: [number, number], hold?: string) {
  const scale = await scaleOf(page);
  await page.mouse.move(...from);
  if (hold) await page.keyboard.down(hold);
  await page.mouse.down();
  for (const part of [0.3, 0.7, 1])
    await page.mouse.move(from[0] + by[0] * scale * part, from[1] + by[1] * scale * part);
  // The frame says how a thing is drawn a moment after it is picked.
  await page.waitForTimeout(100);
  await page.mouse.move(from[0] + by[0] * scale, from[1] + by[1] * scale);
}

async function middle(page: Page, id: string): Promise<[number, number]> {
  // A line has a place too, but counts as hidden, since it has no height.
  let box = await element(page, id).first().boundingBox();
  // The frame can draw it anew at any moment, so the place that was found is the one that is used.
  await expect
    .poll(async () => (box ??= await element(page, id).first().boundingBox()))
    .toBeTruthy();
  if (!box) throw new Error(`${id} has no place.`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

test('a drag moves something and writes its place, in one step of undo', async ({
  page,
  engine,
}) => {
  const was = (await element(page, 'title').boundingBox())!;
  const scale = await scaleOf(page);
  await pull(page, await middle(page, 'title'), [100, 300], 'Alt');
  // It shows before it is let go, and nothing is written yet.
  const shown = (await element(page, 'title').boundingBox())!;
  expect(shown.x - was.x).toBeCloseTo(100 * scale, 0);
  expect(code(engine)).toContain('x={160} y={190}');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'title')).toContain('x={260} y={490}');
  await expect
    .poll(async () => (await element(page, 'title').boundingBox())!.y - was.y)
    .toBeCloseTo(300 * scale, 0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => tag(engine, 'title')).toContain('x={160} y={190}');
});

test('a drag lines up with what is there, and shows it', async ({ page, engine }) => {
  await pull(page, await middle(page, 'title'), [3, 140]);
  await expect(page.locator('.mc-guide[data-way="down"]')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.mc-guide')).toHaveCount(0);
  await expect.poll(() => tag(engine, 'title')).toContain('x={160} y={3');
});

test('escape takes a drag back', async ({ page, engine }) => {
  const was = (await element(page, 'title').boundingBox())!;
  await pull(page, await middle(page, 'title'), [100, 300]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await element(page, 'title').boundingBox())!.y).toBe(was.y);
  expect(code(engine)).toContain('x={160} y={190}');
});

test('what the code works out moves as a whole', async ({ page, engine }) => {
  await pull(page, await middle(page, 'bar'), [0, -100], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'bar')).toContain('transform="translate(0 -100)"');
  expect(tag(engine, 'bar')).toContain('y={BASE - days * TALL}');
});

test('handles give a box another size, and a line other ends', async ({ page, engine }) => {
  engine.put('scenes/by-month.tsx', code(engine).replaceAll('{BASE}', '{880}'));
  await page.mouse.click(...(await middle(page, 'last-bar')));
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await pull(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [60, 40], 'Alt');
  await expect(page.locator('.mc-size')).toHaveText('300 × 490');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect
    .poll(() => tag(engine, 'last-bar'))
    .toContain('x={1420} y={430} width={300} height={490}');

  await page.mouse.click(...(await middle(page, 'axis')));
  await expect(page.locator('.mc-handle[data-side="end"]')).toHaveCount(2);
  const end = (await page.locator('.mc-handle').nth(1).boundingBox())!;
  await pull(page, [end.x + end.width / 2, end.y + end.height / 2], [-200, 30], 'Shift');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(() => tag(engine, 'axis')).toContain('x2={1560} y2={880}');
});

test('the corner of a text makes its letters larger', async ({ page, engine }) => {
  await page.mouse.click(...(await middle(page, 'title')));
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await pull(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [300, 0]);
  await page.mouse.up();
  await expect
    .poll(() => Number(/fontSize=\{(\d+)\}/.exec(tag(engine, 'title') ?? '')?.[1]))
    .toBeGreaterThan(90);
  expect(tag(engine, 'title')).toContain('x={160}');
});

test('the arrow keys move what is picked, and several presses are one step', async ({
  page,
  engine,
}) => {
  await page.mouse.click(...(await middle(page, 'title')));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => tag(engine, 'title')).toContain('x={171} y={191}');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => tag(engine, 'title')).toContain('x={160} y={190}');
});

test('a box drawn on the empty frame picks what it touches, and they move together', async ({
  page,
  engine,
}) => {
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  await pull(page, [frame.x + 4, frame.y + 4], [600, 270]);
  await expect(page.locator('.mc-net')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  await pull(page, await middle(page, 'measure'), [50, 20], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'title')).toContain('x={210} y={210}');
  expect(tag(engine, 'measure')).toContain('x={210} y={280}');
});

test('things become one group, move and grow as one, and stay there when it is taken apart', async ({
  page,
  engine,
}) => {
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  await pull(page, [frame.x + 4, frame.y + 4], [600, 270]);
  await page.mouse.up();
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  const heading = page.locator('.mc-properties h2').first();
  await page.keyboard.press('ControlOrMeta+g');
  await expect(heading).toHaveText('Group');
  await expect
    .poll(() => code(engine))
    .toMatch(/<g data-dc-id="group">\s*<text\s+data-dc-id="title"/);
  await pull(page, await middle(page, 'measure'), [50, 20], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'group')).toContain('translate(50 20)');
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await pull(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [200, 0], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'group')).toContain('scale(');
  await page.waitForTimeout(300);
  const places = async () =>
    [...(await middle(page, 'title')), ...(await middle(page, 'measure'))].map(Math.round);
  const were = await places();
  await page.keyboard.press('ControlOrMeta+Shift+g');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  await expect.poll(() => code(engine)).not.toContain('data-dc-id="group"');
  await page.waitForTimeout(300);
  const are = await places();
  are.forEach((n, i) => expect(Math.abs(n - were[i]!)).toBeLessThan(2));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => code(engine)).toContain('data-dc-id="group"');
  // What was picked before is picked again.
  await expect(heading).toHaveText('Group');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  // Also when the engine takes a quick change and the group together.
  await page.waitForTimeout(900);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(heading).toHaveText('Group');
  await page.waitForTimeout(900);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  await page.waitForTimeout(900);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ControlOrMeta+g');
  await expect(heading).toHaveText('Group');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  await expect.poll(() => code(engine)).not.toContain('data-dc-id="group"');
  // Someone who works on something else keeps that.
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(heading).toHaveText('Group');
  await page.waitForTimeout(900);
  await page.locator('.mc-line-label', { hasText: 'Title' }).first().click();
  await expect(heading).not.toHaveText('Group');
  const other = await heading.textContent();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(900);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(500);
  await expect(heading).toHaveText(other!);
});

test('the play buttons go before the handles of something that hangs over the edge', async ({
  page,
  engine,
}) => {
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: `import { color } from '@kit';
export default function ByMonth() {
  return <g><rect data-dc-id="low" x={800} y={700} width={400} height={400} fill={color.accent} /></g>;
}
`,
    timeline: { version: 1, tracks: {} },
  });
  await page.locator('.mc-line-label', { hasText: 'Low' }).first().click();
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const [button, handle, scale] = [
    (await play.boundingBox())!,
    (await page.locator('.mc-handle[data-side="sw"]').boundingBox())!,
    await scaleOf(page),
  ];
  // Its lower left corner to the middle of the button.
  const goes = {
    x: 800 + (button.x + button.width / 2 - handle.x - handle.width / 2) / scale,
    y: 400 + (button.y + button.height / 2 - handle.y - handle.height / 2) / scale,
  };
  await page
    .getByRole('textbox', { name: 'From the left, pixels' })
    .fill(String(Math.round(goes.x)));
  await page.keyboard.press('Enter');
  const high = page.getByRole('textbox', { name: 'Height, pixels' });
  await high.fill(String(Math.round(goes.y)));
  await high.press('Enter');
  await expect
    .poll(async () => {
      const at = (await page.locator('.mc-handle[data-side="sw"]').boundingBox())!;
      return Math.hypot(
        at.x + at.width / 2 - button.x - button.width / 2,
        at.y + at.height / 2 - button.y - button.height / 2,
      );
    })
    .toBeLessThan(4);
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('a group whose parts arrive one by one shows once it is pasted', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const row = (text: string) => page.locator('.mc-line-label', { hasText: text }).first();
  await row('Title').click();
  await row('Measure').click({ modifiers: ['Shift'] });
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+g');
  await expect(page.locator('.mc-properties h2').first()).toHaveText('Group');
  // Its parts have their rows under its own, a step further in.
  const left = (text: string) =>
    row(text).evaluate((one) => parseFloat(getComputedStyle(one).paddingLeft));
  expect(await left('Title')).toBeGreaterThan(await left('Group'));
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+c');
  // At its start, where none of it is there yet.
  await page.locator('.mc-ruler .mc-line-track').click({ position: { x: 1, y: 6 } });
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => code(engine)).toContain('data-dc-id="group-2"');
  const seen = () =>
    scene(page)
      .locator('.scene[data-shown] [data-dc-id="title-2"]')
      .evaluate((one) => Number(getComputedStyle(one).opacity));
  await expect.poll(seen).toBe(1);
});

test('a group that was turned or made larger comes apart with everything in place', async ({
  page,
  engine,
}) => {
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  await pull(page, [frame.x + 4, frame.y + 4], [600, 270]);
  await page.mouse.up();
  await page.keyboard.press('ControlOrMeta+g');
  await expect(page.locator('.mc-properties h2').first()).toHaveText('Group');
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await pull(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [200, 0], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => tag(engine, 'group')).toContain('scale(');
  const parts = scene(page).locator(
    '.scene[data-shown] [data-dc-id="title"], .scene[data-shown] [data-dc-id="measure"]',
  );
  const places = () =>
    parts.evaluateAll((all) =>
      all.map((one) => {
        const { a, b } = (one as SVGGraphicsElement).getScreenCTM()!;
        const box = (one as SVGGraphicsElement).getBoundingClientRect();
        const middle = [box.x + box.width / 2, box.y + box.height / 2];
        return [...middle, 100 * Math.atan2(b, a)].map(Math.round);
      }),
    );
  const same = async (were: number[][]) => {
    await page.waitForTimeout(400);
    const are = await places();
    were.flat().forEach((n, i) => expect(Math.abs(n - are.flat()[i]!), `${i}`).toBeLessThan(3));
  };
  const turn = page.getByRole('textbox', { name: 'Turn' });
  await turn.fill('20');
  await turn.press('Enter');
  await expect
    .poll(() => JSON.parse(engine.file('scenes/by-month.timeline.json')).tracks.group?.rotate)
    .toEqual([[0, 20]]);
  await page.waitForTimeout(300);
  const turned = await places();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+Shift+g');
  await expect.poll(() => code(engine)).not.toContain('data-dc-id="group"');
  await same(turned);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => code(engine)).toContain('data-dc-id="group"');
});

test('something is turned on the scene, and a part of a turned group gets larger', async ({
  page,
  engine,
}) => {
  /** Where the corners of something are on the screen, from the top left one as the clock goes. */
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  const corners = async (id: string) => {
    const all = await scene(page)
      .locator(`.scene[data-shown] [data-dc-id="${id}"]`)
      .evaluate((one: SVGGraphicsElement) => {
        const { x, y, width, height } = one.getBBox();
        const to = one.getScreenCTM()!;
        return [
          [x, y],
          [x + width, y],
          [x + width, y + height],
          [x, y + height],
        ].map(([x, y]) => {
          const p = new DOMPoint(x, y).matrixTransform(to);
          return { x: p.x, y: p.y };
        });
      });
    return all.map(({ x, y }) => ({ x: x + frame.x, y: y + frame.y }));
  };
  const far = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const tracks = () => JSON.parse(engine.file('scenes/by-month.timeline.json')).tracks;
  await page.mouse.click(...(await middle(page, 'title')));
  const grip = async (of: string) => {
    const { x, y, width, height } = (await page.locator(of).boundingBox())!;
    return [x + width / 2, y + height / 2] as [number, number];
  };
  const [x, y] = await grip('.mc-turner');
  const [a, , c] = await corners('title');
  const [mx, my] = [(a!.x + c!.x) / 2, (a!.y + c!.y) / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  const turn = (32 * Math.PI) / 180;
  const r = x - mx;
  await page.keyboard.down('Shift');
  await page.mouse.move(mx + r * Math.cos(turn), my + r * Math.sin(turn), { steps: 6 });
  await expect(page.locator('.mc-size')).toHaveText('30°');
  const seen = await corners('title');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(() => tracks().title?.rotate).toEqual([[0, 30]]);
  await page.waitForTimeout(500);
  // It stands where the drag showed it, and so does its frame.
  const stands = await corners('title');
  seen.forEach((p, i) => expect(far(p, stands[i]!), `${i}`).toBeLessThan(3));
  const [sx, sy] = await grip('.mc-handle[data-side="se"]');
  expect(far({ x: sx, y: sy }, stands[2]!)).toBeLessThan(3);

  // The corner goes with the pointer, and the one across from it stays.
  const longer = async (id: string, by: number, still = 4) => {
    const was = await corners(id);
    const [hx, hy] = await grip('.mc-handle[data-side="se"]');
    const way = [was[2]!.x - was[0]!.x, was[2]!.y - was[0]!.y] as const;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + by * way[0], hy + by * way[1], { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const is = await corners(id);
        return far(is[2]!, is[0]!) / far(was[2]!, was[0]!);
      })
      .toBeCloseTo(1 + by, 1);
    await page.waitForTimeout(800);
    const is = await corners(id);
    expect(far(is[0]!, was[0]!)).toBeLessThan(still);
  };
  await longer('title', 0.2);
  await page.locator('.mc-line-label', { hasText: 'Measure' }).click({ modifiers: ['Shift'] });
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+g');
  await expect(page.locator('.mc-properties h2').first()).toHaveText('Group');
  const field = page.getByRole('spinbutton', { name: 'Turn' }).or(page.getByLabel('Turn')).first();
  await field.fill('-20');
  await field.press('Enter');
  await expect.poll(() => tracks().group?.rotate).toEqual([[0, -20]]);
  await page.waitForTimeout(500);
  await page.locator('.mc-line-label', { hasText: 'Title' }).first().click();
  // The group turns around its middle, and that is elsewhere once a part of it is larger.
  await longer('title', 0.2, 20);
});

test('what a motion has moved, or a turned group holds upright, stays under the pointer', async ({
  page,
  engine,
}) => {
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: `import { color } from '@kit';
export default function ByMonth() {
  return (
    <g>
      <rect width={1920} height={1080} fill={color.canvas} />
      <rect data-dc-id="card" x={200} y={200} width={400} height={200} fill={color.accent} />
      <g data-dc-id="group">
        <rect data-dc-id="part" x={1000} y={600} width={400} height={200} fill={color.text} />
        <circle data-dc-id="late" cx={700} cy={900} r={60} fill={color.accent} />
      </g>
    </g>
  );
}
`,
    timeline: {
      version: 1,
      tracks: {
        card: {
          x: [
            [0, 0],
            [1, 500],
          ],
        },
        group: { rotate: [[0, 180]] },
        part: { rotate: [[0, 180]] },
        late: { enter: { preset: 'fade', at: 5, dur: 0.5 } },
      },
    },
  });
  // It is gone for a moment while the scene is drawn anew.
  const box = async (id: string) =>
    (await scene(page).locator(`.scene[data-shown] [data-dc-id="${id}"]`).boundingBox()) ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };
  const at = (of: { x: number; y: number; width: number; height: number }, x: number, y: number) =>
    [of.x + x * of.width, of.y + y * of.height] as const;
  await expect.poll(async () => (await box('card')).width).toBeGreaterThan(0);
  const row = (name: string) => page.locator('.mc-line-label', { hasText: name }).first();
  await row('Card').click();
  await page.waitForTimeout(500);
  const was = await box('card');
  const turner = (await page.locator('.mc-turner').boundingBox())!;
  await page.mouse.move(...at(turner, 0.5, 0.5));
  await page.mouse.down();
  await page.mouse.move(...at(was, 0.5, 2), { steps: 6 });
  await expect(page.locator('.mc-size')).toHaveText('90°');
  const middleOf = (b: typeof was) => at(b, 0.5, 0.5).map(Math.round);
  const near = (a: number[], b: number[]) =>
    a.forEach((n, i) => expect(Math.abs(n - b[i]!)).toBeLessThan(3));
  near(middleOf(await box('card')), middleOf(was));
  await page.mouse.up();
  await page.waitForTimeout(900);
  near(middleOf(await box('card')), middleOf(was));

  // It is upright, since its own turn takes back that of its group.
  await row('Part').click();
  await page.waitForTimeout(500);
  const part = await box('part');
  const scale = await scaleOf(page);
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  near([...at(corner, 0.5, 0.5)], [...at(part, 1, 1)]);
  await page.mouse.move(...at(corner, 0.5, 0.5));
  await page.mouse.down();
  await page.mouse.move(...at(part, 1.5, 1.5), { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box('part')).width / scale)).toBeGreaterThan(590);
  expect((await box('part')).width / scale).toBeLessThan(610);
});

test('the sides of turned things are pulled, and several turn around their middle', async ({
  page,
  engine,
}) => {
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: `import { color } from '@kit';
export default function ByMonth() {
  return (
    <g>
      <rect width={1920} height={1080} fill={color.canvas} />
      <rect data-dc-id="card" x={300} y={200} width={400} height={200} fill={color.accent} />
      <line data-dc-id="rule" x1={1000} y1={300} x2={1400} y2={300} stroke={color.text} strokeWidth={8} />
      <text data-dc-id="words" x={400} y={700} fontSize={80} fill={color.text}>A long line of words that can wrap</text>
    </g>
  );
}
`,
    timeline: {
      version: 1,
      tracks: { card: { rotate: [[0, 30]] }, words: { rotate: [[0, 15]] } },
    },
  });
  const scale = await scaleOf(page);
  /** The upper left corner of something and the way that its upper side goes, in the pixels of the clip. */
  const stands = (id: string) =>
    scene(page)
      .locator(`.scene[data-shown] [data-dc-id="${id}"]`)
      .last()
      .evaluate((one: SVGGraphicsElement, scale) => {
        const { x, y, width, height } = one.getBBox();
        const m = one.getScreenCTM()!;
        const p = new DOMPoint(x, y).matrixTransform(m);
        const size = Math.hypot(m.a, m.b) / scale;
        return { x: p.x / scale, y: p.y / scale, width: width * size, height: height * size };
      }, scale);
  const row = (name: string) => page.locator('.mc-line-label', { hasText: name }).first();
  const pullSide = async (side: string, by: [number, number]) => {
    await page.waitForTimeout(500);
    const box = (await page.locator(`.mc-handle[data-side="${side}"]`).boundingBox())!;
    await pull(page, [box.x + box.width / 2, box.y + box.height / 2], by);
    await page.mouse.up();
    await page.waitForTimeout(900);
  };
  await expect(row('Card')).toBeVisible();
  await row('Card').click();
  const card = await stands('card');
  await pullSide('e', [173, 100]);
  const wider = await stands('card');
  expect(Math.abs(wider.width - card.width - 200)).toBeLessThan(6);
  expect(wider.height).toBeCloseTo(card.height, 0);
  expect(Math.hypot(wider.x - card.x, wider.y - card.y)).toBeLessThan(4);

  // With Shift down halfway it keeps its shape, from what it was.
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await page.mouse.move(corner.x + 5, corner.y + 5);
  await page.mouse.down();
  await page.mouse.move(corner.x + 60, corner.y + 5, { steps: 4 });
  await page.keyboard.down('Shift');
  await page.mouse.move(corner.x + 80, corner.y + 50, { steps: 4 });
  await page.waitForTimeout(200);
  const held = await stands('card');
  expect(held.width / held.height).toBeCloseTo(wider.width / wider.height, 1);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.waitForTimeout(900);
  const kept = await stands('card');
  expect(Math.abs(kept.width - held.width)).toBeLessThan(4);

  // Its lines are broken anew, and the first one begins where it did.
  await row('Words').click();
  const words = await stands('words');
  const width = page
    .getByRole('spinbutton', { name: 'Width' })
    .or(page.getByLabel('Width'))
    .first();
  await width.fill('700');
  await width.press('Enter');
  await expect.poll(() => tag(engine, 'words')).toContain('data-wrap={700}');
  await page.waitForTimeout(900);
  const broken = await stands('words');
  expect(broken.height).toBeGreaterThan(2 * words.height);
  expect(Math.hypot(broken.x - words.x, broken.y - words.y)).toBeLessThan(6);

  await row('Card').click();
  await row('Rule').click({ modifiers: ['Shift'] });
  await page.waitForTimeout(500);
  const turner = (await page.locator('.mc-turner').boundingBox())!;
  const [x, y] = [turner.x + 11, turner.y + 11];
  await page.keyboard.down('Shift');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 10, y + 130, { steps: 6 });
  const says = await page.locator('.mc-size').textContent();
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const by = parseInt(says!);
  expect(by).toBeGreaterThan(0);
  const tracks = () => JSON.parse(engine.file('scenes/by-month.timeline.json')).tracks;
  await expect.poll(() => tracks().card.rotate).toEqual([[0, 30 + by]]);
  // The line lies at that angle by its ends.
  const ends = ['x1', 'y1', 'x2', 'y2'].map((name) =>
    Number(new RegExp(`${name}=\\{(-?[\\d.]+)`).exec(tag(engine, 'rule')!)![1]),
  );
  const lies = Math.atan2(ends[3]! - ends[1]!, ends[2]! - ends[0]!) * (180 / Math.PI);
  expect(Math.abs(lies - by)).toBeLessThan(1);
});

test('something goes to another place when it is dragged at another time', async ({
  page,
  engine,
}) => {
  await page.mouse.click(...(await middle(page, 'title')));
  await page.getByRole('button', { name: 'Add a change' }).click();
  await page.getByRole('menuitem', { name: 'Move across' }).click();
  const ruler = page.locator('.mc-ruler .mc-line-track');
  const { width } = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: width * 0.9, y: 6 } });
  await expect(page.locator('.mc-way')).toHaveCount(0);
  await pull(page, await middle(page, 'title'), [400, 300], 'Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.getByRole('status').filter({ hasText: 'It is here at' })).toBeVisible();
  // The code is as it was: only its time line has the two places.
  expect(tag(engine, 'title')).toContain('x={160} y={190}');
  const track = () => JSON.parse(engine.file('scenes/by-month.timeline.json')).tracks.title;
  await expect.poll(() => track().x?.length).toBe(2);
  expect(track().x[1][1]).toBeCloseTo(400, -1);
  expect(track().y[1][1]).toBeCloseTo(300, -1);
  // Its way shows, and an end of it can be dragged too.
  const point = page.locator('.mc-point');
  await expect(point).toHaveCount(1);
  const box = (await point.boundingBox())!;
  await pull(page, [box.x + 12, box.y + 12], [0, 100]);
  await page.mouse.up();
  await expect.poll(() => track().y[0][1]).toBeCloseTo(100, -1);
});

test('several things get larger as one, and go back in one step', async ({ page, engine }) => {
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  await pull(page, [frame.x + 4, frame.y + 4], [600, 270]);
  await page.mouse.up();
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(2);
  await expect(page.locator('.mc-handle')).toHaveCount(4);
  const size = (id: string) => Number(/fontSize=\{(\d+)\}/.exec(tag(engine, id)!)![1]);
  const was = [size('title'), size('measure')] as const;
  const gap = async () => (await middle(page, 'measure'))[1] - (await middle(page, 'title'))[1];
  const apart = await gap();
  const corner = (await page.locator('.mc-handle[data-side="se"]').boundingBox())!;
  await pull(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [400, 0], 'Alt');
  const shown = await gap();
  expect(shown).toBeGreaterThan(apart * 1.1);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => size('title')).toBeGreaterThan(was[0]);
  expect(size('measure') / was[1]).toBeCloseTo(size('title') / was[0], 1);
  // It stays as the drag showed it.
  await page.waitForTimeout(300);
  expect(Math.abs((await gap()) - shown)).toBeLessThan(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => [size('title'), size('measure')]).toEqual([...was]);
});

test('something is turned by a number, and gets larger while it is', async ({ page, engine }) => {
  await page.mouse.click(...(await middle(page, 'title')));
  const field = page.getByRole('spinbutton', { name: 'Turn' }).or(page.getByLabel('Turn')).first();
  await field.fill('20');
  await field.press('Enter');
  const track = () => JSON.parse(engine.file('scenes/by-month.timeline.json')).tracks.title?.rotate;
  await expect.poll(track).toEqual([[0, 20]]);
  await expect(page.locator('.mc-handle')).toHaveCount(6);
  await field.fill('0');
  await field.press('Enter');
  await expect.poll(track).toBeUndefined();
});

test('the command menu knows other words, and takes what it does not know to AI', async ({
  page,
}) => {
  await page.mouse.click(...(await middle(page, 'title')));
  const best = page.locator('.dc-command-item').first();
  const look = async (typed: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: 'Commands' }).fill(typed);
  };
  for (const [typed, found] of [
    ['blur', 'Blur over time'],
    ['keyframe', 'over time'],
    ['rotate', 'Turn'],
    ['voiceover', 'Record narration'],
    ['template', 'New clip'],
    ['crop', 'Crop'],
  ] as const) {
    await look(typed);
    await expect(best).toContainText(found);
    await page.keyboard.press('Escape');
  }
  await look('lock the title');
  await expect(best).toContainText('Ask AI: “lock the title”');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Comment' })).toHaveText('lock the title');
});

test('a copy goes beside where the arrow keys have just put the first', async ({
  page,
  engine,
}) => {
  await page.mouse.click(...(await middle(page, 'title')));
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => tag(engine, 'title')).toContain('x={160} y={210}');
  await expect.poll(() => tag(engine, 'title-2')).toMatch(/y=\{2[3-9]\d\}/);
});

test('arrow keys count before the frame has said how what was just picked is drawn', async ({
  page,
  engine,
}) => {
  const [clientX, clientY] = await middle(page, 'title');
  // All in one go, so that the frame gets no turn in between.
  await page.evaluate(
    async ({ clientX, clientY }) => {
      const at = document.elementFromPoint(clientX, clientY)!;
      const how = {
        clientX,
        clientY,
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
      };
      at.dispatchEvent(new PointerEvent('pointerdown', { ...how, buttons: 1 }));
      at.dispatchEvent(new PointerEvent('pointerup', how));
      at.dispatchEvent(new MouseEvent('click', how));
      await Promise.resolve();
      const press = (key: string, more: object) =>
        document
          .getElementById('mc-frame')!
          .dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
          );
      press('ArrowDown', { shiftKey: true });
      await Promise.resolve();
      press('d', { ctrlKey: true, code: 'KeyD' });
    },
    { clientX, clientY },
  );
  await expect.poll(() => tag(engine, 'title-2')).toBeTruthy();
  expect(tag(engine, 'title')).toContain('x={160} y={200}');
});

test('something can be deleted right after the arrow keys moved it', async ({ page, engine }) => {
  await page.mouse.click(...(await middle(page, 'title')));
  // The frame has said where it is.
  await expect(page.locator('.mc-handle').first()).toBeVisible();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Delete');
  await expect.poll(() => tag(engine, 'title')).toBeUndefined();
  await expect(page.getByText('Someone else changed')).toBeHidden();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => tag(engine, 'title')).toContain('y={200}');
});

test('words stay where they are when they are lined up or typed on, also when turned', async ({
  page,
  engine,
}) => {
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    source: `import { color } from '@kit';
export default function ByMonth() {
  return (
    <g>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="level" x={300} y={200} fontSize={60} fill={color.text}>Level words</text>
      <text data-dc-id="leaning" x={400} y={500} fontSize={80} fill={color.text}>Leaning</text>
      <text data-dc-id="wide" x={900} y={300} data-wrap={600} fontSize={60} fill={color.text}>Wide</text>
      <circle data-dc-id="dot" cx={1500} cy={800} r={100} fill={color.accent} />
    </g>
  );
}
`,
    timeline: {
      version: 1,
      tracks: { leaning: { rotate: [[0, 30]] }, wide: { rotate: [[0, 20]] } },
    },
  });
  const scale = await scaleOf(page);
  /** Where a text begins, in the pixels of the clip. */
  const begins = (id: string) =>
    scene(page)
      .locator(`.scene[data-shown] [data-dc-id="${id}"]`)
      .last()
      .evaluate((one: SVGTextElement, scale) => {
        // It is drawn anew just now.
        if (!one.getNumberOfChars()) return { x: NaN, y: NaN };
        const p = new DOMPoint(one.getBBox().x, one.getStartPositionOfChar(0).y);
        const at = p.matrixTransform(one.getScreenCTM()!);
        return { x: at.x / scale, y: at.y / scale };
      }, scale);
  const away = async (id: string, from: { x: number; y: number }) => {
    const now = await begins(id);
    return Math.hypot(now.x - from.x, now.y - from.y);
  };
  const row = (name: string) => page.locator('.mc-line-label', { hasText: name }).first();
  const align = (to: string) =>
    page.getByRole('group', { name: 'Align' }).getByRole('button', { name: to }).click();
  for (const [name, id] of [
    ['Level', 'level'],
    ['Leaning', 'leaning'],
  ] as const) {
    await row(name).click();
    const was = await begins(id);
    for (const [to, anchor] of [
      ['Right', 'end'],
      ['Center', 'middle'],
      ['Left', 'start'],
    ] as const) {
      await align(to);
      await expect.poll(() => tag(engine, id)).toContain(`textAnchor="${anchor}"`);
      await expect.poll(() => away(id, was)).toBeLessThan(2.5);
    }
  }
  // Also with one press right after the other.
  await row('Level').click();
  const start = await begins('level');
  await align('Right');
  await align('Left');
  await page.waitForTimeout(700);
  expect(tag(engine, 'level')).toContain('textAnchor="start"');
  expect(await away('level', start)).toBeLessThan(2.5);
  // In a room of its own it goes to the other side of that, along its own line.
  await row('Wide').click();
  const was = await begins('wide');
  const letters = await element(page, 'wide').evaluate(
    (one: SVGTextElement) => one.getBBox().width,
  );
  await align('Right');
  const turn = (20 * Math.PI) / 180;
  const goes = {
    x: was.x + (600 - letters) * Math.cos(turn),
    y: was.y + (600 - letters) * Math.sin(turn),
  };
  await expect.poll(() => away('wide', goes)).toBeLessThan(3);

  await row('Leaning').click();
  const before = await begins('leaning');
  await page.keyboard.press('Enter');
  await expect(scene(page).getByRole('textbox', { name: 'Words' })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' a little more');
  await page.keyboard.press('Enter');
  await page.keyboard.type('and more');
  await page.keyboard.press('Escape');
  await expect(scene(page).getByRole('textbox', { name: 'Words' })).toHaveCount(0);
  expect(await away('leaning', before)).toBeLessThan(2.5);
  await expect.poll(() => code(engine)).toContain('and more');
  await page.waitForTimeout(900);
  expect(await away('leaning', before)).toBeLessThan(2.5);

  // What keeps its shape gets larger from its corner.
  await row('Dot').click();
  const wide = page.getByRole('textbox', { name: 'Width, pixels' });
  await expect(wide).toHaveValue('200');
  await wide.fill('300');
  await wide.press('Enter');
  await expect.poll(() => tag(engine, 'dot')).toContain('cx={1550} cy={850} r={150}');

  await row('Leaning').click();
  await row('Wide').click({ modifiers: ['Shift'] });
  await expect(page.getByRole('textbox', { name: /^Turn/ })).toHaveAttribute(
    'placeholder',
    'Mixed',
  );
});
