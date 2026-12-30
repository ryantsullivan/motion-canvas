import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { poseAt, type Track } from '@canvas/design/motion';
import { read, timelineOf, type Clip } from '../src/clip';
import { placedApart, stacked } from '../src/review/Marks';
import {
  clipWith,
  readSuggestions,
  redrawn,
  retimed,
  difference,
  recounted,
  saysOf,
  showsAt,
  type Suggestion,
} from '../src/review/suggestions';
import {
  answer,
  begin,
  goesToClaude,
  rangeOf,
  reword,
  readThreads,
  setStatus,
  starts,
  takeBack,
  type Words,
} from '../src/review/threads';
import { resend, snapshot } from '../src/unsent';

const YOU: Words['author'] = { kind: 'person', name: 'Ada' };

/** A clip of two scenes, in whose first one the title arrives at 0.5 s. */
function doc() {
  const made = new Y.Doc();
  const put = (map: string, key: string, value: unknown) =>
    made.getMap(map).set(key, JSON.stringify(value));
  put('clip', 'title', 'Access');
  put('clip', 'scenes', ['wait', 'ask']);
  put('scenes', 'wait', { name: 'The wait', seconds: 4 });
  put('scenes', 'ask', { name: 'The ask', seconds: 5 });
  put('timelines', 'wait/tracks', {});
  put('tracks', 'wait/title', { enter: { at: 0.5, dur: 0.4 } });
  made.getMap('files').set('scenes/wait.tsx', new Y.Text('one'));
  return made;
}

describe('threads', () => {
  it('begin with what the engine needs, and are answered in order', () => {
    const live = doc();
    const id = begin(
      live,
      { scene: 'wait', from: 1, to: 2 },
      { author: YOU, body: 'a', toClaude: true },
    );
    expect(JSON.parse(live.getMap('threads').get(id) as string)).toEqual({
      version: 1,
      anchor: { scene: 'wait', from: 1, to: 2 },
      status: 'open',
    });
    setStatus(live, id, 'resolved');
    answer(live, readThreads(live)[0]!, { author: YOU, body: 'b', toClaude: false });
    const [thread] = readThreads(live);
    expect(thread).toMatchObject({ status: 'open', comments: [{ body: 'a' }, { body: 'b' }] });
    expect(goesToClaude(thread!)).toBe(true);
    for (const { id: comment } of thread!.comments) takeBack(live, id, comment);
    expect(readThreads(live)).toEqual([]);
    expect(live.getMap('threads').size).toBe(0);
  });

  it('show an answer from an older clip as AI, and keep what the person is called', () => {
    const live = new Y.Doc();
    const at = '2026-01-02T09:00:00Z';
    const say = (id: string, kind: string) =>
      live
        .getMap('comments')
        .set(
          `t/${id}`,
          JSON.stringify({ author: { kind, name: 'Claude' }, body: 'a', createdAt: at }),
        );
    live.getMap('threads').set('t', JSON.stringify({ version: 1, anchor: {}, status: 'open' }));
    say('a', 'person');
    say('b', 'claude');
    const [thread] = readThreads(live);
    expect(thread!.comments.map((c) => c.author.name)).toEqual(['Claude', 'AI']);
    expect(goesToClaude(thread!)).toBe(true);
  });

  it('go to the AI while they say @ai, but not from a web page', () => {
    const live = new Y.Doc();
    const id = begin(live, {}, { author: YOU, body: 'a', toClaude: false });
    const goes = (thread = id) => goesToClaude(readThreads(live).find((t) => t.id === thread)!);
    const [first] = readThreads(live)[0]!.comments;
    expect(goes()).toBe(false);
    for (const tag of ['@ai', '@claude']) {
      reword(live, id, first!.id, `${tag} b`);
      expect(goes()).toBe(true);
      reword(live, id, first!.id, 'b');
      expect(goes()).toBe(false);
    }
    // One that the person sent stays sent.
    const other = begin(live, {}, { author: YOU, body: '@ai a', toClaude: true });
    const sent = readThreads(live).find((t) => t.id === other)!.comments[0]!;
    reword(live, other, sent.id, 'a');
    expect(goes(other)).toBe(true);
    const copy = { author: YOU, body: 'a', createdAt: '2026-01-02T09:00:00Z', via: 'copy' };
    live.getMap('comments').set(`${id}/${first!.id}`, JSON.stringify(copy));
    reword(live, id, first!.id, '@ai b');
    expect(goes()).toBe(false);
  });

  it('that were not confirmed are sent again after the connection was lost', () => {
    const live = doc();
    const before = snapshot(live);
    begin(live, {}, { author: YOU, body: 'kept', toClaude: false });
    const fresh = doc();
    expect(resend(fresh, { before, after: snapshot(live) })).toBe(true);
    expect(readThreads(fresh)[0]!.comments[0]!.body).toBe('kept');
  });
});

describe('the stretch of a comment', () => {
  const clip = read(doc());
  it('moves with its element and stays in the scene', () => {
    const at = (anchor: object) => rangeOf(clip, { scene: 'wait', ...anchor });
    expect(at({ from: 1, to: 2, elements: ['title'], movedAt: 0.2 })).toEqual([1.3, 2.3]);
    expect(at({ from: 1, to: 9 })).toEqual([1, 4]);
    expect(at({ from: 1, to: 2, elements: ['gone'], movedAt: 0.2 })).toEqual([1, 2]);
    expect(at({})).toBeNull();
    expect(rangeOf(clip, { scene: 'gone', from: 1 })).toBeNull();
  });
  it('starts with the first move', () => {
    expect(starts({ enter: { at: 0.4, dur: 1 } })).toBe(0.4);
    expect(
      starts({
        y: [
          [1, 0],
          [2, 5],
        ],
        opacity: [[0.7, 0]],
      }),
    ).toBe(0.7);
    expect(starts(undefined)).toBeUndefined();
  });
  it('goes under the ones it overlaps', () => {
    expect(
      stacked([
        [0, 2],
        [1, 3],
        [2, 4],
      ]),
    ).toEqual([[0, 1, 0], 2]);
    expect(stacked([])).toEqual([[], 1]);
  });
});

describe('suggestions', () => {
  const live = doc();
  const clip = read(live);
  const about = {
    id: 's',
    reason: '',
    createdAt: '',
    maps: [],
    scenes: ['wait'],
    words: [],
    ids: {},
  };
  it('say what they do, and leave the clip alone', () => {
    const after = clipWith(
      live,
      [
        ['tracks', 'wait/title', JSON.stringify({ enter: { at: 1.5, dur: 0.4 } })],
        ['scenes', 'wait', JSON.stringify({ name: 'The wait', seconds: 6 })],
        ['scenes', 'ask', null],
        ['clip', 'scenes', JSON.stringify(['wait'])],
        ['files', 'scenes/wait.tsx', 'two'],
        [
          'files',
          'captions/en.json',
          '{"version":1,"cues":[{"scene":"wait","at":0,"until":1,"text":"Hi"}]}',
        ],
      ],
      clip,
    );
    expect(read(live)).toEqual(clip);
    expect(retimed(clip, after, 'wait')).toEqual(['title']);
    expect(saysOf({ ...about, after, base: clip }, (_scene, id) => id)).toEqual([
      'The scene “The ask” is taken out',
      'The wait lasts 6 s instead of 4 s',
      'The wait has other captions in English',
      'The wait is drawn in another way',
      'title arrives at 1.5 s instead of 0.5 s',
    ]);
  });
  it('say what is different about how something moves', () => {
    const says = (enter: object | undefined, more: object = {}) => {
      const title = JSON.stringify({ ...(enter ? { enter } : {}), ...more });
      const after = clipWith(live, [['tracks', 'wait/title', title]], clip);
      return saysOf({ ...about, after, base: clip }, (_scene, id) => id);
    };
    const { at, dur } = timelineOf(clip, 'wait').tracks!.title!.enter!;
    expect(says({ at, dur, preset: 'rise' })).toEqual([
      'title arrives with “Rise” instead of “Fade”',
    ]);
    expect(says({ at: 1, dur: 2, preset: 'rise' }, { rotate: [[1, 45]] })).toEqual([
      `title arrives at 1 s instead of ${at} s, with “Rise” instead of “Fade”, in 2 s instead of ${dur} s and turns differently`,
    ]);
    expect(says(undefined, { rotate: [[1, 45]], origin: [0, 0] })[0]).toMatch(
      /no longer arrives, turns differently and grows around another point$/,
    );
    expect(says({ at, dur: 2 })).toEqual([`title arrives in 2 s instead of ${dur} s`]);
    expect(says({ at, dur }, { rotate: [[1, 45]] })).toEqual(['title turns differently']);
    expect(says({ at, dur }, { '--pick': [[1, 2]] })).toEqual([
      'title counts, or points something out, differently',
    ]);
    expect(says({ at, dur, ease: 'linear' })).toEqual(['title moves with another pace']);
  });
  it('tell which numbers of a chart are others, and which rows come or go', () => {
    expect(recounted('month,days\nMay,9\nJune,8\n', 'month,days\nMay,5\nJuly,8\n')).toEqual([
      { place: 'May, days', from: '9', to: '5' },
      { place: 'New row, July', from: '', to: '8' },
      { place: 'Row taken out, June', from: '8', to: '' },
    ]);
    // The names of the columns are no row, and a new column says nothing of the others.
    const days = 'month,days\nMay,9\nJune,8\n';
    expect(recounted(days, days.replace('month', 'Month'))).toEqual([
      { place: 'Column 1', from: 'month', to: 'Month' },
    ]);
    expect(recounted(days, 'month,team,days\nMay,North,9\nJune,South,8\n')).toEqual([
      { place: 'Column 2', from: '', to: 'team' },
      { place: 'May, team', from: '', to: 'North' },
      { place: 'June, team', from: '', to: 'South' },
    ]);
    expect(recounted(days, 'month\nMay\nJune\n')).toEqual([
      { place: 'Column taken out', from: 'days', to: '' },
    ]);
    expect(recounted(days, 'month,days\nJune,8\nMay,9\n')).toEqual([
      { place: 'Rows in order', from: 'May, June', to: 'June, May' },
    ]);
    expect(recounted('team,won,lost\nNorth,5,2\n', 'team,lost,won\nNorth,2,5\n')).toEqual([
      { place: 'Columns in order', from: 'team, won, lost', to: 'team, lost, won' },
    ]);
    // The same cells, written in another way.
    expect(recounted(days, 'month,days\r\n"May",9\r\nJune,8\r\n')).toEqual([]);
    // Rows with one name go by their place, and a long list is cut.
    const many = (n: number) => `a,b\n${`x,${n}\n`.repeat(12)}`;
    const told = recounted(many(1), many(2));
    expect(told).toHaveLength(9);
    expect(told.at(-1)!.place).toBe('And 4 more in this chart');
  });
  it('show the part of a long text that is another', () => {
    const long = 'In January people waited fourteen days, and nobody has asked why it is so long.';
    expect(difference(long, long.replace('why it is so long.', 'for less.'))).toEqual({
      before: '… fourteen days, and nobody has asked',
      gone: 'why it is so long.',
      come: 'for less.',
      after: '',
    });
    expect(difference('', 'New words.')).toEqual({
      before: '',
      gone: '',
      come: 'New words.',
      after: '',
    });
    expect(difference('One two.', 'One two two.')).toMatchObject({
      gone: '',
      come: 'two',
    });
  });
  it('keep what is known of them when others come', () => {
    const put = (id: string, createdAt: string) =>
      live
        .getMap('suggestions')
        .set(
          id,
          JSON.stringify({ reason: id, createdAt, changes: [{ in: 'tracks' }, { in: 'tracks' }] }),
        );
    put('b', '2027-01-01T00:00:00Z');
    const [known] = readSuggestions(live, []);
    put('a', '2027-01-02T00:00:00Z');
    const all = readSuggestions(live, [{ ...known!, after: clip }]);
    expect(all.map((s) => [s.id, s.after !== null, s.maps])).toEqual([
      ['b', true, ['tracks']],
      ['a', false, ['tracks']],
    ]);
  });
  it('name what is drawn in another way', () => {
    const was = '<g><text data-dc-id="title" x={1} /><rect data-dc-id="bar" /></g>';
    const now = '<g><text data-dc-id="title" x={2} /><rect data-dc-id="line" /></g>';
    expect(redrawn('The wait', was, now, (id) => id)).toBe(
      'The wait, new: line; gone: bar; changed: title',
    );
    const more = was.replace('<rect', '<line data-dc-id="rule" /><rect');
    expect(redrawn('The wait', was, more, (id) => id)).toBe('The wait, new: rule');
    expect(redrawn('The wait', '<g/>', '<g />', (id) => id)).toBe(
      'The wait is drawn in another way',
    );
  });
});

describe('the moment at which a suggested timing is shown', () => {
  /** Where it goes for a title that has one track and would have the other. */
  const at = (was: Track | null, now: Track | null) => {
    const [live, after] = [was, now].map((track) => {
      const made = doc();
      if (track) made.getMap('tracks').set('wait/title', JSON.stringify(track));
      else made.getMap('tracks').delete('wait/title');
      return read(made);
    }) as [Clip, Clip];
    const suggestion = { base: live, after, ids: {} } as unknown as Suggestion;
    return { pose: showsAt(suggestion, 'wait'), live };
  };
  const poses = (was: Track | null, now: Track | null) => {
    const { pose, live } = at(was, now);
    return [was, now].map((track) => poseAt(track ?? {}, pose!.at, live.height));
  };
  const enter = { at: 1, dur: 0.6, preset: 'fade' };

  it('has something new on its way, and not gone or already there', () => {
    for (const preset of ['fade', 'rise', 'scale', 'grow-up', 'draw']) {
      const [still, moves] = poses(null, { enter: { ...enter, preset } });
      expect(still!.opacity).toBe(1);
      expect(moves!.hidden).toBe(false);
      const there = moves!.opacity * moves!.draw * moves!.scaleY;
      expect(there).toBeGreaterThan(0.2);
      expect(there).toBeLessThan(0.8);
    }
    const [, leaves] = poses({ enter }, { enter, exit: { at: 3, dur: 0.6 } });
    expect(leaves!.opacity).toBeGreaterThan(0.2);
    expect(leaves!.opacity).toBeLessThan(0.8);
  });

  it('has one of the two there and the other not, when it comes at another time', () => {
    for (const [was, now] of [
      [0.2, 2],
      [2, 0.2],
    ]) {
      const [a, b] = poses({ enter: { ...enter, at: was! } }, { enter: { ...enter, at: now! } });
      expect(a!.hidden).not.toBe(b!.hidden);
    }
  });

  it('is inside the motion when only the way it moves is another', () => {
    const slides = { enter: { ...enter, preset: 'slide-left' } };
    const [a, b] = poses({ enter: { ...enter, preset: 'rise' } }, slides);
    expect(a!.opacity).toBeGreaterThan(0.2);
    expect(Math.abs(a!.y - b!.y)).toBeGreaterThan(5);
    const [slow, fast] = poses({ enter }, { enter: { ...enter, dur: 2 } });
    expect(Math.abs(slow!.opacity - fast!.opacity)).toBeGreaterThan(0.2);
  });

  it('sees that a chart comes part by part, and that the camera goes elsewhere', () => {
    const { pose } = at({ enter }, { enter: { ...enter, preset: 'build' } });
    expect(pose!.at).toBeGreaterThan(1);
    expect(pose!.at).toBeLessThan(1.6);
    const [live, after] = [1, 3].map((from) => {
      const made = doc();
      const zoom = [
        [from, 1],
        [from + 0.5, 2],
      ];
      made.getMap('timelines').set('wait/camera', JSON.stringify({ zoom }));
      return read(made);
    }) as [Clip, Clip];
    const suggestion = { base: live, after, ids: {} } as unknown as Suggestion;
    expect(showsAt(suggestion, 'wait')!.at).toBeCloseTo(1.5, 1);
  });

  it('is nowhere when nothing looks different', () => {
    expect(at({ enter }, { enter }).pose).toBeNull();
    const film = [{ src: 'a.mp4', at: 0, out: 3 }];
    expect(at({ film }, { film: [{ ...film[0]!, muted: true }] }).pose).toBeNull();
  });
});

describe('suggested words on the frame', () => {
  const frame = { top: 0, bottom: 100 };
  const one = (top: number, left = 0) => ({ top, left, right: left + 50, height: 20 });

  it('go below each other', () => {
    expect(placedApart([one(10), one(12), one(12, 60)], frame)).toEqual([10, 32, 12]);
  });
  it('stay on the frame, over what is under it', () => {
    expect(placedApart([one(85), one(95)], frame)).toEqual([56, 78]);
  });
  it('are left out when there is no place', () => {
    const tops = placedApart([one(0), one(20), one(40), one(60), one(80)], frame);
    expect(tops.filter((top) => top !== null)).toHaveLength(4);
  });
});
