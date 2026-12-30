import { describe, expect, it } from 'vitest';
import { flat, withLines, wordsEdits, wrapped } from '../src/lines';
import type { Element } from '../src/studio';

const element = (id: string, name: string, more: Partial<Element> = {}): Element => ({
  id,
  name,
  line: 1,
  pinned: name === 'text',
  repeated: false,
  direct: true,
  text: false,
  texts: [],
  props: {},
  ...more,
});
const further = (id: string, words: string) =>
  element(id, 'tspan', {
    parent: 'title',
    text: true,
    texts: [words],
    props: { x: { value: 100 }, dy: { value: '1.2em' } },
  });

describe('a text of several lines', () => {
  const title = element('title', 'text', { texts: ['One'] });

  it('is one text with line breaks', () => {
    const read = withLines([title, further('a', 'Two'), further('b', 'Three')]);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ text: true, texts: ['One\nTwo\nThree'], lines: ['a', 'b'] });
  });

  it('is left alone when a part of it is something else', () => {
    const bold = element('b', 'tspan', { parent: 'title', text: true, texts: ['bold'] });
    const all = [title, bold];
    expect(withLines(all)).toBe(all);
  });

  it('is written line by line, with what is left over taken out', () => {
    expect(wordsEdits('title', [], 'One\nA < B', 100)).toEqual([
      { op: 'setText', id: 'title', text: 'One' },
      {
        op: 'insert',
        parent: 'title',
        index: 0,
        jsx: '<tspan x={100} dy="1.2em">A &#60; B</tspan>',
      },
    ]);
    expect(wordsEdits('title', ['a', 'b'], 'One\n2', 100)).toEqual([
      { op: 'setText', id: 'title', text: 'One', run: 0 },
      { op: 'setText', id: 'a', text: '2' },
      { op: 'remove', id: 'b' },
    ]);
    // Where it stands is worked out by the code, so there is no place for another line.
    expect(wordsEdits('title', [], 'One\n two', null)).toEqual([
      { op: 'setText', id: 'title', text: 'One two' },
    ]);
  });

  it('keeps the lines that it has where there is no place for another', () => {
    expect(wordsEdits('title', ['a'], 'One\n2\n3', null)).toEqual([
      { op: 'setText', id: 'title', text: 'One', run: 0 },
      { op: 'setText', id: 'a', text: '2 3' },
    ]);
    expect(wordsEdits('title', ['a'], 'One', null)).toEqual([
      { op: 'setText', id: 'title', text: 'One', run: 0 },
      { op: 'remove', id: 'a' },
    ]);
  });

  it('is broken between words, where it gets too wide', () => {
    const wide = (words: string) => words.length;
    expect(wrapped('one two three', 7, wide)).toBe('one two\vthree');
    expect(wrapped('one\nextraordinary two', 7, wide)).toBe('one\nextraordinary\vtwo');
  });

  it('is broken between words that have no space between them, and comes back whole', () => {
    const wide = (words: string) => words.length;
    for (const text of [
      '我们在十五天之前就把所有的权限都开好了，然后新同事就可以开始工作。',
      'พนักงานใหม่ได้รับสิทธิ์ทั้งหมดในวันแรก ครับ',
      '今日は Go で書いた「新しい」機能を見ます。',
    ]) {
      const lines = wrapped(text, 10, wide);
      expect(lines.split('\v').length).toBeGreaterThan(2);
      expect(lines).not.toMatch(/\v[，。」]/);
      expect(flat(lines)).toBe(text);
    }
    expect(flat('one\vtwo')).toBe('one two');
  });

  it('knows a line that was broken from one that was begun', () => {
    const soft = further('b', 'Three');
    soft.props['data-soft'] = { value: 'true' };
    const [read] = withLines([
      { ...title, props: { x: { value: 100 } } },
      further('a', 'Two'),
      soft,
    ]);
    expect(read).toMatchObject({ texts: ['One\nTwo\vThree'], level: true });
    expect(wordsEdits('title', [], 'One\vTwo', 100)[1]).toMatchObject({
      jsx: '<tspan x={100} dy="1.2em" data-soft="true">Two</tspan>',
    });
    // The person began a line where one was only broken before.
    expect(wordsEdits('title', ['a'], 'One\nTwo', 100, 'One\vTwo')).toContainEqual({
      op: 'setProp',
      id: 'a',
      name: 'data-soft',
      value: null,
    });
  });
});
