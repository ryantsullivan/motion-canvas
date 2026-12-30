// Text of several lines. SVG breaks no lines by itself, so the first line stands in the `text` itself and
// each of the others in a `tspan` under it. The page has all of it as one text with line breaks: `\n` where
// the person began a line, and `SOFT` where one was broken because it had no more room.
import { numberOf } from './numbers';
import type { Edit, Element } from './studio';

/** How far a line is under the one before it. The preview's field and the code have the same. */
export const LEADING = 1.2;
/** Between two lines that are one, of a text that has a width (`data-wrap`). */
export const SOFT = '\v';
/** Scripts that are written without a space between words. */
const JOINED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff00-\uff65]/u;
/** Whether two lines are joined without a space, by the letters where they meet. */
const joins = (before: string, after: string) =>
  JOINED.test([...before].at(-1) ?? '') && JOINED.test([...after][0] ?? '');
/** The words as a person typed them, whatever room they have. */
export const flat = (text: string) =>
  text.split(SOFT).reduce((all, line) => all + (joins(all, line) ? '' : ' ') + line);
/** How wide a text may get before its lines are broken, when it has a width of its own. */
export const widthOf = (element: Element | undefined): number | null =>
  (element && element.props['data-wrap'] && numberOf(element, 'data-wrap')) || null;

/** Take the elements that are only a further line of a text into that text. */
export function withLines(elements: Element[]): Element[] {
  const gone = new Set<string>();
  const out = elements.map((element) => {
    if (element.name !== 'text' || element.text || element.texts.length !== 1) return element;
    const parts = elements.filter(({ parent }) => parent === element.id);
    const further = (e: Element) =>
      e.name === 'tspan' && e.text && !e.pinned && e.direct && !!e.props.x && !!e.props.dy;
    if (!parts.length || !parts.every(further)) return element;
    parts.forEach(({ id }) => gone.add(id));
    const texts = [
      element.texts[0]! +
        parts.map((e) => (e.props['data-soft'] ? SOFT : '\n') + (e.texts[0] ?? '')).join(''),
    ];
    const x = numberOf(element, 'x');
    const level = x !== undefined && parts.every((e) => numberOf(e, 'x') === x);
    return { ...element, text: true, texts, lines: parts.map(({ id }) => id), level };
  });
  return gone.size ? out.filter(({ id }) => !gone.has(id)) : elements;
}

const asCode = (words: string) => words.replace(/[{}<>&]/g, (c) => `&#${c.charCodeAt(0)};`);
// A line without anything in it would take no room.
const line = (words: string) => words.trim() || '\u00a0';

/** A text without a place for another line keeps those it has, and the rest goes on in the last one. */
const asMany = (text: string, further: number) => {
  const all = text.split(/[\n\v]/).map((one) => one.trim());
  if (all.length <= further + 1) return all;
  return [...all.slice(0, further), all.slice(further).join(' ').trim()];
};
/** Whether each line after the first goes on with the one before it. */
const softs = (text: string) =>
  [...text].filter((c) => c === '\n' || c === SOFT).map((c) => c === SOFT);

/**
 * What gives a text these words. `lines` are the ids of the lines that it has after the first one, and
 * `was` is what it says now.
 */
export function wordsEdits(
  id: string,
  lines: string[],
  text: string,
  x: number | null,
  was = '',
): Edit[] {
  const [first, ...others] = (x === null ? asMany(text, lines.length) : text.split(/[\n\v]/)).map(
    (words, i, all) => (all.length > 1 || i ? line(words) : words),
  );
  const run = lines.length ? { run: 0 } : {};
  const [soft, had] = [x === null ? [] : softs(text), softs(was)];
  return [
    { op: 'setText', id, text: first!, ...run },
    ...others.flatMap((words, i): Edit[] => {
      const own = lines[i];
      if (own === undefined)
        return [
          {
            op: 'insert',
            parent: id,
            index: i,
            jsx: `<tspan x={${x}} dy="${LEADING}em"${soft[i] ? ' data-soft="true"' : ''}>${asCode(words)}</tspan>`,
          },
        ];
      return [
        { op: 'setText', id: own, text: words },
        ...(Boolean(soft[i]) === Boolean(had[i])
          ? []
          : [
              { op: 'setProp', id: own, name: 'data-soft', value: soft[i] ? 'true' : null } as Edit,
            ]),
      ];
    }),
    ...lines.slice(others.length).map((id): Edit => ({ op: 'remove', id })),
  ];
}

/**
 * What a line can be broken into. A space goes where a line is broken at it, so `flat` has to know it was
 * there: between two letters of a script without spaces nobody could, and those stay together.
 */
function pieces(line: string): { text: string; space: boolean }[] {
  const out: { text: string; space: boolean }[] = [];
  const words = new Intl.Segmenter(undefined, { granularity: 'word' });
  line.split(' ').forEach((word, nth) => {
    const parts = JOINED.test(word) ? [...words.segment(word)].map((it) => it.segment) : [word];
    parts.forEach((text, i) => {
      const last = out.at(-1);
      const space = nth > 0 && i === 0;
      const stays = last && (space ? joins(last.text, text) : !joins(last.text, text));
      // A line does not begin with a full stop, nor end with an opening bracket.
      const held =
        last &&
        !space &&
        (/^[\p{Pe}\p{Pf}\p{Po}ー]/u.test(text) || /[\p{Ps}\p{Pi}]$/u.test(last.text));
      if (last && (stays || held)) last.text += (space ? ' ' : '') + text;
      else out.push({ text, space });
    });
  });
  return out;
}

/** Break a line where it gets wider than `most`. The breaks that are made here are soft ones. */
export function wrapped(text: string, most: number, wide: (words: string) => number): string {
  const lines = text.split('\n').map((whole) => {
    const out: string[] = [];
    let now = '';
    for (const { text, space } of pieces(whole)) {
      const next = now && space ? `${now} ${text}` : now + text;
      if (now && wide(next) > most) {
        out.push(now);
        now = text;
      } else now = next;
    }
    return [...out, now].join(SOFT);
  });
  return lines.join('\n');
}
