import { expect, test } from 'vitest';
import * as Y from 'yjs';
import type { Film } from '../player/film';
import type { Clip } from '../src/clip';
import { bringIn, pageOf } from '../src/review/fromPage';
import { goesToClaude, placed, readThreads } from '../src/review/threads';

const clip = { scenes: [{ id: 'one', name: 'One', seconds: 4 }], timelines: {} } as unknown as Clip;
const remark = (id: string, more: object = {}) => ({
  id,
  scene: 'one',
  at: 1.5,
  name: 'Ada',
  body: 'Slower.',
  createdAt: '2026-01-02T03:04:05.000Z',
  ...more,
});
const from = (comments: unknown) =>
  pageOf({ scenes: [{ id: 'one', name: 'One' }], comments } as unknown as Film);

test('comments of a page begin threads that ask AI for nothing', () => {
  const doc = new Y.Doc();
  const page = from([
    remark('aaaaaaaa', { body: 'Hello @claude', toClaude: true, author: { kind: 'claude' } }),
    remark('bbbbbbbb', { scene: 'gone' }),
    remark('cccccccc', { at: 99, name: ' ' }),
  ]);
  expect(bringIn(doc, clip, page)).toHaveLength(3);
  expect(bringIn(doc, clip, page)).toHaveLength(0);
  const threads = new Map(readThreads(doc).map((t) => [t.id, t]));
  const first = threads.get('t-aaaaaaaa')!;
  expect(first.anchor).toEqual({ scene: 'one', from: 1.5, to: 1.5 });
  expect(first.comments[0]).toMatchObject({ author: { kind: 'person', name: 'Ada' }, via: 'copy' });
  expect(first.comments[0]!.toClaude).toBeUndefined();
  expect(goesToClaude(first)).toBe(false);
  expect(threads.get('t-bbbbbbbb')!.anchor).toEqual({});
  expect(threads.get('t-cccccccc')!.anchor.from).toBe(4);
  expect(threads.get('t-cccccccc')!.comments[0]!.author.name).toBe('Someone');
});

test('a comment goes along when its scene was merged into another', () => {
  const one = { ...clip.scenes[0]!, merged: [{ id: 'two', at: 2 }] };
  const doc = new Y.Doc();
  bringIn(doc, { ...clip, scenes: [one] }, from([remark('aaaaaaaa', { scene: 'two' })]));
  const { anchor } = readThreads(doc)[0]!;
  expect(anchor).toEqual({ scene: 'two', from: 1.5, to: 1.5 });
  expect(placed({ ...clip, scenes: [one] }, anchor)).toEqual({ scene: 'one', from: 3.5, to: 3.5 });
});

test('half a character is made whole, since the engine could not read it', () => {
  const page = from([
    remark('aaaaaaaa', { body: 'a\ud800', name: '\ud800' }),
    remark('bbbbbbbb', { body: `${'a'.repeat(4999)}😀` }),
  ]);
  for (const { body, name } of page.comments) expect(body + name).not.toMatch(/\p{Surrogate}/u);
});

test('what is no comment is left out, and a time that has not come is now', () => {
  const later = remark('dddddddd', { createdAt: '2999-01-01T00:00:00Z' });
  const page = from([null, 3, remark('../../x'), remark('eeeeeeee', { body: ' ' }), later]);
  expect(page.comments.map(({ id }) => id)).toEqual(['dddddddd']);
  expect(Date.parse(page.comments[0]!.createdAt)).toBeLessThanOrEqual(Date.now());
  expect(from('no list').comments).toEqual([]);
});
