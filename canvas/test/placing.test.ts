import { describe, expect, test } from 'vitest';
import { bandFor } from '../src/adding';
import {
  between,
  cropTo,
  freed,
  freedTrack,
  moveBy,
  numberOf,
  pivotOf,
  placedBy,
  pulled,
  resizeBy,
  sizedBy,
  snap,
} from '../src/placing';
import type { Drawn } from '../src/protocol';
import type { Edit, Element, Setting } from '../src/studio';

const element = (name: string, props: Record<string, unknown>, more: Partial<Element> = {}) =>
  ({
    id: 'it',
    name,
    line: 1,
    pinned: true,
    repeated: false,
    direct: true,
    text: false,
    texts: [],
    props: Object.fromEntries(
      Object.entries(props).map(([k, v]): [string, Setting] => [
        k,
        typeof v === 'function' ? { code: 'x + 1' } : { value: v },
      ]),
    ),
    ...more,
  }) satisfies Element;
const code = () => 0;
const drawn = (around: Drawn['around'] = [1, 0, 0, 1, 0, 0]): Drawn => ({
  id: 'it',
  box: { x: 100, y: 100, width: 200, height: 100 },
  turns: { x: 100, y: 100, width: 200, height: 100 },
  around,
  stands: null,
  ends: null,
  fill: '',
  stroke: '',
  strokeWidth: 0,
  fontSize: 0,
  fontWeight: 400,
  align: 'start',
  opacity: 1,
});
const props = (edits: Edit[]) =>
  Object.fromEntries(edits.map((e) => (e.op === 'setProp' ? [e.name, e.value] : [e.op, e])));
const moved = (it: Element, by = { x: 30, y: -20 }, as = drawn()) => {
  const all = moveBy(it, [it], as, by);
  return 'edits' in all ? props(all.edits) : all.track;
};

test('reads numbers as the code writes them', () => {
  expect(numberOf(element('rect', { x: '12' }), 'x')).toBe(12);
  expect(numberOf(element('rect', {}), 'x', 7)).toBe(7);
  expect(numberOf(element('rect', { x: code }), 'x')).toBeUndefined();
  expect(numberOf(element('rect', { width: '50%' }), 'width')).toBeUndefined();
});

describe('a move', () => {
  test('changes the numbers that say where it is', () => {
    expect(moved(element('rect', { x: 10, y: 50 }))).toEqual({ x: 40, y: 30 });
    expect(moved(element('circle', { cx: 10, cy: 50 }))).toEqual({ cx: 40, cy: 30 });
    expect(moved(element('line', { x1: 1, y1: 2, x2: 3, y2: 4 }))).toEqual({
      x1: 31,
      y1: -18,
      x2: 33,
      y2: -16,
    });
    expect(moved(element('rect', { x: 10, y: 50 }), { x: 5, y: 0 })).toEqual({ x: 15 });
  });
  test('goes through a transform where code or a shape says it', () => {
    expect(moved(element('path', {}))).toEqual({ transform: 'translate(30 -20)' });
    expect(moved(element('g', { transform: 'translate(5, 5) scale(2) rotate(3)' }))).toEqual({
      transform: 'translate(35 -15) scale(2) rotate(3)',
    });
    expect(moved(element('rect', { x: code, y: 1 }))).toEqual({ transform: 'translate(30 -20)' });
  });
  test('goes through the timeline where the code leaves nothing to write', () => {
    expect(moved(element('g', { transform: code }))).toEqual({ x: 30, y: -20 });
    expect(moved(element('Badge', {}))).toEqual({ x: 30, y: -20 });
  });
  test('counts in what is around it', () => {
    const half = drawn([0.5, 0, 0, 0.5, 100, 0]);
    expect(moved(element('rect', { x: 0, y: 0 }), { x: 10, y: 0 }, half)).toEqual({ x: 20 });
  });
  test('starts from where a component puts itself', () => {
    expect(moved(element('BarChart', {}), { x: 1, y: 1 })).toEqual({ x: 161, y: 321 });
  });
});

describe('another size', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };
  test('a pulled side leaves the other where it is', () => {
    expect(pulled(box, 'e', { x: 50, y: 9 }, false)).toEqual({ ...box, width: 250 });
    expect(pulled(box, 'nw', { x: 20, y: 10 }, false)).toEqual({
      x: 120,
      y: 110,
      width: 180,
      height: 90,
    });
    expect(pulled(box, 'se', { x: 200, y: 0 }, true)).toEqual({ ...box, width: 400, height: 200 });
    expect(pulled(box, 'e', { x: -900, y: 0 }, false).width).toBe(8);
  });
  test('is written in the numbers of its kind', () => {
    const by = between(box, { x: 100, y: 100, width: 400, height: 200 });
    const rect = element('rect', { x: 100, y: 100, width: 200, height: 100 });
    expect(props(resizeBy(rect, [rect], drawn(), by))).toEqual({
      x: 100,
      y: 100,
      width: 400,
      height: 200,
    });
    const text = element('text', { x: 100, y: 190, fontSize: 40 }, { text: true });
    expect(props(resizeBy(text, [text], drawn(), by))).toEqual({ x: 100, y: 280, fontSize: 80 });
    const group = element('g', {});
    expect(props(resizeBy(group, [group], drawn(), by))).toEqual({
      transform: 'translate(-100 -100) scale(2)',
    });
  });
  test('a crop has a picture fill its new box, by the side that shows', () => {
    const box = { x: 10.4, y: 20, width: 50, height: 60 };
    const picture = element('image', {
      width: 1,
      height: 1,
      preserveAspectRatio: 'xMinYMin meet',
    });
    expect(props(cropTo(picture, drawn(), box))).toEqual({
      x: 10,
      y: 20,
      width: 50,
      height: 60,
      preserveAspectRatio: 'xMinYMin slice',
    });
    const film = element('Film', { width: 1, height: 1, fit: 'contain' });
    expect(props(cropTo(film, drawn(), box)).fit).toBeNull();
  });
  test('a line gets longer by its ends', () => {
    const line = element('line', { x1: 10, y1: 20, x2: 30, y2: 20 });
    const by = { x: 5, y: 0, scaleX: 2, scaleY: 2 };
    expect(props(resizeBy(line, [line], drawn(), by))).toEqual({ x1: 25, y1: 40, x2: 65, y2: 40 });
  });
  test('is only offered where it can be written', () => {
    const how = (it: Element) => sizedBy(it, [it], drawn());
    expect(how(element('rect', { width: 1, height: 1 }))).toBe('free');
    expect(how(element('image', { width: 1, height: 1 }))).toBe('crop');
    expect(how(element('rect', { width: code, height: 1 }))).toBe('whole');
    expect(how(element('g', { transform: 'rotate(20)' }))).toBeNull();
    expect(how(element('g', { transform: 'translate(9 2) scale(-1 1)' }))).toBeNull();
    expect(how(element('Badge', {}))).toBeNull();
    expect(how(element('rect', { width: 1, height: 1 }, { repeated: true }))).toBeNull();
  });
});

test('a transform is read back as it is written', () => {
  expect(placedBy(element('g', { transform: 'translate(3 4) scale(2 3) rotate(9)' }))).toEqual({
    x: 3,
    y: 4,
    scaleX: 2,
    scaleY: 3,
    rest: 'rotate(9)',
  });
});

test('lines up edges and middles that are near, and says where', () => {
  const other = { x: 0, y: 0, width: 1000, height: 600 };
  const { by, guides } = snap({ x: 396, y: 40, width: 200, height: 100 }, [other], 6);
  expect(by).toEqual({ x: 4, y: 0 });
  expect(guides).toEqual([{ way: 'down', at: 500, from: 0, to: 600 }]);
  expect(snap({ x: 380, y: 40, width: 200, height: 100 }, [other], 6).guides).toEqual([]);
});

describe('a chart keeps clear of what is there', () => {
  const usual = { y: 0.28, height: 0.6 };
  const text = (y: number, height = 0.1, x = 0.3) => ({ x, y, width: 0.4, height });

  test('it is where it always is when nothing is in its way', () => {
    expect(bandFor([], 0.8, usual)).toEqual(usual);
    expect(bandFor([text(0.1)], 0.8, usual)).toEqual(usual);
  });
  test('it goes below or above a heading in the middle, whichever has more room', () => {
    const below = bandFor([text(0.4)], 0.8, usual);
    expect(below.y).toBeCloseTo(0.54);
    expect(below.y + below.height).toBeCloseTo(0.94);
    const above = bandFor([text(0.6)], 0.8, usual);
    expect(above.y).toBeCloseTo(0.06);
    expect(above.y + above.height).toBeCloseTo(0.56);
  });
  test('it is where it always is when there is no room to read it in', () => {
    expect(bandFor([text(0.2), text(0.45), text(0.7)], 0.8, usual)).toEqual(usual);
  });
});

test('what leaves a group stays where it was', () => {
  const group = (transform: string) => element('g', { transform }, { id: 'group' });
  const out = (one: Element, transform: string) => {
    const edits = freed(one, [one], group(transform));
    return edits && Object.fromEntries(edits.map((e) => ('value' in e ? [e.name, e.value] : [])));
  };
  const box = element('rect', { x: 10, y: 20, width: 5, height: 5 });
  expect(out(box, 'translate(5 6)')).toEqual({ x: 15, y: 26 });
  expect(out(box, 'translate(5 6) scale(2)')).toEqual({ transform: 'translate(5 6) scale(2)' });
  const moved = element('path', { transform: 'translate(3 4) rotate(9)' });
  expect(out(moved, 'translate(5 6) scale(2)')).toEqual({
    transform: 'translate(11 14) scale(2) rotate(9)',
  });
  expect(out(moved, 'rotate(5)')).toEqual({ transform: 'rotate(5) translate(3 4) rotate(9)' });
  const chart = element('Donut', { x: 1, y: 2 });
  expect(out(chart, 'translate(5 6)')).toEqual({ x: 6, y: 8 });
  // It takes the size of the group, and its letters with it.
  expect(out(element('Donut', { x: 10, y: 20, width: 100, height: 50 }), 'scale(2)')).toEqual({
    x: 20,
    y: 40,
    width: 200,
    height: 100,
    size: 72,
  });
  expect(out(element('Own', { x: 1, y: 2 }), 'scale(2)')).toBeNull();
  // Letters cannot be stretched, and a chart not mirrored.
  expect(out(element('CountUp', {}), 'scale(2 1)')).toBeNull();
  expect(out(element('Donut', {}), 'scale(-1 1)')).toBeNull();
  expect(out({ ...box, repeated: true }, 'translate(5 6)')).toBeNull();
  expect(freed(box, [box], element('g', {}))).toEqual([]);
});

test('what moves in a group goes as far once the group is gone', () => {
  const group = (transform: string) => element('g', { transform }, { id: 'group' });
  const track = { x: [[0, 0] as [number, number], [1, 200] as [number, number]] };
  expect(freedTrack(track, group('translate(5 6)'))).toEqual(track);
  expect(freedTrack(track, group('scale(2)'))).toEqual({
    x: [
      [0, 0],
      [1, 400],
    ],
  });
  expect(freedTrack(track, group('rotate(9)'))).toBeNull();
  expect(freedTrack({ enter: undefined }, group('rotate(9)'))).toEqual({ enter: undefined });
});

test('what leaves a group that is turned keeps the turn', () => {
  const box = element('rect', { x: 100, y: 0, width: 10, height: 10 });
  const middle = pivotOf(box, { turns: { x: 100, y: 0, width: 10, height: 10 } }, [0.5, 0.5]);
  expect(middle).toEqual({ x: 105, y: 5 });
  const turned = { degrees: 90, pivot: { x: 5, y: 5 } };
  const edits = freed(box, [box], element('g', {}), turned, middle);
  expect(edits?.map((e) => 'value' in e && [e.name, e.value])).toEqual([
    ['x', 0],
    ['y', 100],
  ]);
  expect(freed(box, [box], element('g', { transform: 'scale(2 1)' }), turned, middle)).toBeNull();
  expect(freedTrack(undefined, element('g', {}), 90)).toEqual({ rotate: [[0, 90]] });
  // A way that it goes is turned with it.
  const goes = { x: [[0, 0] as const, [1, 100, 'in'] as const] };
  expect(freedTrack(goes, element('g', { transform: 'scale(2)' }), 90)).toEqual({
    x: [
      [0, 0],
      [1, 0, 'in'],
    ],
    y: [
      [0, 0],
      [1, 200, 'in'],
    ],
    rotate: [[0, 90]],
  });
  // Not when it goes across and down at times of their own.
  expect(freedTrack({ ...goes, y: [[0.5, 10]] }, element('g', {}), 90)).toBeNull();
  const spins = { rotate: [[0, 0] as [number, number], [1, 45] as [number, number]] };
  expect(freedTrack(spins, element('g', {}), 90)).toEqual({
    rotate: [
      [0, 90],
      [1, 135],
    ],
  });
});
