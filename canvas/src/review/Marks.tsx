// Where comments and suggestions are: along the timeline, on the strip of the whole clip, and on the
// frame.
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Avatar, ChangePreview, ContextMenu } from '@canvas/design';
import { drag } from '../dragging';
import { useEditor, useReview } from '../hooks';
import type { Box } from '../protocol';
import { lengthOf, onFrame, presence, spans, stretchInSeconds } from '../timing';
import { suggestionMenu, threadMenu } from './menus';
import type { ReviewState } from './review';
import { oldId, retimed, tracksOf, type Suggestion } from './suggestions';
import { rangeOf, type Thread } from './threads';

const percent = (part: number) => `${part * 100}%`;
const within = (part: number) => percent(Math.min(1, Math.max(0, part)));

/** Put ranges that overlap under each other. Answers with the line of each, and how many there are. */
export function stacked(ranges: [number, number][], least = 0): [number[], number] {
  const ends: number[] = [];
  const lines = ranges.map(([from, to]) => {
    const free = ends.findIndex((end) => end <= from + 0.0005);
    const line = free < 0 ? ends.length : free;
    ends[line] = Math.max(to, from + least);
    return line;
  });
  return [lines, Math.max(1, ends.length)];
}

/** How much of the scene the mark of a comment on all of it covers at most. */
const WHOLE = 0.4;

/** The comments on the scene in the preview, each over the stretch it is about. */
export function CommentLane({ length }: { length: number }) {
  const [editor, { clip, scene }] = useEditor();
  const [review, { threads, open, unread, draft }] = useReview();
  const track = useRef<HTMLDivElement>(null);
  /** The stretch that is being drawn. */
  const [drawn, setDrawn] = useState<[number, number] | null>(null);
  const here = threads
    .filter((t) => t.anchor.scene === scene && (t.status === 'open' || t.id === open))
    .map((thread): [Thread, [number, number] | null] => [
      thread,
      rangeOf(editor.live, thread.anchor),
    ])
    .sort(([, a], [, b]) => (a?.[0] ?? 0) - (b?.[0] ?? 0));
  // A mark is as wide as what it holds, however short its stretch. One that is about no stretch is short,
  // so that there is always room to draw one.
  const [lines, count] = stacked(
    here.map(([, range]) => range ?? [0, length * WHOLE]),
    length * 0.05,
  );
  const writing: [number, number] | null =
    draft?.scene === scene && draft.about !== 'clip'
      ? draft.about === 'scene'
        ? [0, length]
        : [draft.from, draft.to]
      : null;
  const shown = drawn ?? writing;
  const draw = (e: PointerEvent<HTMLDivElement>) => {
    if (scene === null) return;
    const { x, width } = e.currentTarget.getBoundingClientRect();
    const at = (to: number) =>
      onFrame(Math.min(1, Math.max(0, (to - x) / width)) * length, clip.fps);
    const start = at(e.clientX);
    // A drag that begins on a comment draws a stretch too, and a press on it opens it.
    const mark = (e.target as Element).closest('.mc-mark');
    // The click that follows a drag, or a drag that was given up, is not a press on it.
    const holdClick = () => {
      if (!mark) return;
      const hold = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
      };
      const free = () => mark.removeEventListener('click', hold, true);
      mark.addEventListener('click', hold, { capture: true, once: true });
      for (const next of ['pointerdown', 'keydown'])
        addEventListener(next, free, { capture: true, once: true });
    };
    const stretch = (to: number): [number, number] => [Math.min(start, to), Math.max(start, to)];
    let last: [number, number] | null = null;
    drag(e, {
      move: (_dx, _dy, event) => setDrawn((last = stretch(at(event.clientX)))),
      drop: () => {
        setDrawn(null);
        holdClick();
        if (last && last[1] > last[0]) review.write(false, last);
      },
      press: () => !mark && review.write(false, [start, Math.min(length, start + 1)]),
      cancel: () => {
        setDrawn(null);
        holdClick();
      },
    });
  };
  return (
    <div className="mc-line mc-lane" style={{ '--lines': count } as React.CSSProperties}>
      <span className="mc-line-label">Comments</span>
      <div
        ref={track}
        className="mc-line-track"
        role="group"
        aria-label="Comments on this scene"
        onPointerDown={draw}
      >
        {here.every(([, range]) => !range) && !shown && (
          <span className="mc-lane-hint" data-beside={here.length > 0 || undefined}>
            Drag here to comment on a stretch of time
          </span>
        )}
        {shown && (
          <span
            className="mc-stretch"
            aria-hidden="true"
            style={{
              left: percent(shown[0] / length),
              width: percent((shown[1] - shown[0]) / length),
            }}
          >
            {drawn && stretchInSeconds(shown)}
          </span>
        )}
        {here.map(([thread, range], i) => {
          const last = thread.comments.at(-1)!;
          const more = thread.comments.length - 1;
          return (
            <ContextMenu key={thread.id} label="Comment" groups={threadMenu(editor, thread)}>
              <button
                type="button"
                className="mc-mark"
                data-kind={last.author.kind}
                data-on={thread.id === open || undefined}
                data-unread={unread.includes(thread.id) || undefined}
                aria-pressed={thread.id === open}
                style={{
                  left: within((range?.[0] ?? 0) / length),
                  ...(range
                    ? { width: within((range[1] - range[0]) / length) }
                    : { maxWidth: percent(WHOLE) }),
                  top: `calc(${lines[i]} * 26px + 1px)`,
                }}
                onClick={() => (thread.id === open ? review.fold() : review.read(thread.id))}
              >
                <Avatar name={last.author.name} kind={last.author.kind} />
                <span className="mc-spoken">
                  {unread.includes(thread.id) && 'New answer. '}
                  Comment from {thread.comments[0]!.author.name}:{' '}
                </span>
                <span className="mc-mark-words">{thread.comments[0]!.body}</span>
                {more > 0 && (
                  <span className="mc-spoken">, {more === 1 ? '1 reply' : `${more} replies`}</span>
                )}
              </button>
            </ContextMenu>
          );
        })}
      </div>
    </div>
  );
}

/** Dots and dashes on the strip of the whole clip. They only show the way, so the strip has the presses. */
export function WholeMarks({ total }: { total: number }) {
  const [editor, { clip }] = useEditor();
  const [, { threads, suggestions, seen }] = useReview();
  const all = spans(clip.scenes);
  const start = (scene: string | undefined) => all.find((s) => s.scene.id === scene);
  const changed = new Set(
    suggestions.filter((s) => seen === null || s.id === seen).flatMap((s) => s.scenes),
  );
  return (
    <span className="mc-whole-marks" aria-hidden="true">
      {[...changed].map((id) => {
        const span = start(id);
        return (
          span && (
            <span
              key={id}
              className="mc-whole-change"
              style={{
                left: percent(span.start / total),
                width: percent((span.end - span.start) / total),
              }}
            />
          )
        );
      })}
      {threads
        .filter((t) => t.status === 'open')
        .map((t) => {
          const span = start(t.anchor.scene);
          if (!span) return null;
          const at = span.start + (rangeOf(editor.live, t.anchor)?.[0] ?? 0);
          return (
            <span
              key={t.id}
              className="mc-whole-dot"
              data-kind={t.comments.at(-1)!.author.kind}
              style={{ left: percent(Math.min(at, lengthOf(clip.scenes)) / total) }}
            />
          );
        })}
    </span>
  );
}

type Lying = Pick<DOMRect, 'left' | 'right' | 'top' | 'height'>;

/** The top for each so that none lies on another and all are inside, or null for what has no place. */
export function placedApart(
  all: Lying[],
  { top, bottom }: Pick<DOMRect, 'top' | 'bottom'>,
): (number | null)[] {
  const GAP = 2;
  const tops: (number | null)[] = all.map((one) => one.top);
  const meet = (a: Lying, b: Lying) => a.left < b.right && a.right > b.left;
  const order = all.map((_, i) => i).sort((a, b) => all[a]!.top - all[b]!.top);
  // Down, away from what is above.
  order.forEach((i, n) => {
    for (const j of order.slice(0, n))
      if (meet(all[i]!, all[j]!)) tops[i] = Math.max(tops[i]!, tops[j]! + all[j]!.height + GAP);
  });
  // And back up from the edge.
  const up = [...order].sort((a, b) => tops[b]! - tops[a]!);
  up.forEach((i, n) => {
    let most = bottom - all[i]!.height - GAP;
    for (const j of up.slice(0, n))
      if (tops[j] !== null && meet(all[i]!, all[j]!))
        most = Math.min(most, tops[j]! - all[i]!.height - GAP);
    tops[i] = Math.min(tops[i]!, most);
    if (tops[i]! < top) tops[i] = null;
  });
  return tops;
}

/** The suggestions that count now: the one that is looked at, or else all of them. */
const inPlay = ({ suggestions, seen }: ReviewState): Suggestion[] =>
  suggestions.filter((s) => seen === null || s.id === seen);

/** On the row of an element: when it would be there instead, and what it would say. */
export function Ghosts({ element, length }: { element: string; length: number }) {
  const [editor, { scene }] = useEditor();
  const [review, state] = useReview();
  if (scene === null) return null;
  const { live } = editor;
  let worded = 0;
  return inPlay(state).map((s) => {
    const { after } = s;
    if (!after) return null;
    // The other of the two: what is suggested, or what is there while the suggestion shows.
    const covers = state.seen === s.id && state.version === 'after';
    const ids = s.ids[scene] ?? {};
    const [old, now] = covers ? [oldId(ids, element), element] : [element, ids[element] ?? element];
    const word = s.words.find((w) => w.scene === scene && w.element === old);
    const moves = retimed(live, after, scene, ids).includes(old);
    if (!word && !moves) return null;
    // Others words for the same text would lie on top of these. They are one below the other on the frame.
    if (word && worded++ && !moves) return null;
    const other = covers ? tracksOf(live, scene)[old] : tracksOf(after, scene)[now];
    const seconds =
      (covers ? live : after).scenes.find((each) => each.id === scene)?.seconds ?? length;
    const { from, to } = presence(other, seconds);
    return (
      <span
        key={s.id}
        className="mc-ghost"
        data-was={covers || undefined}
        data-still={!moves || undefined}
        style={{
          left: within(from / length),
          width: `calc(${within(to / length)} - ${within(from / length)})`,
        }}
      >
        <ContextMenu label="Suggestion" groups={suggestionMenu(editor, s)}>
          <button
            type="button"
            className="mc-ghost-open"
            aria-label={
              covers
                ? 'Suggestion from AI, which shows now. Show the clip as it is'
                : `Suggestion from AI: ${s.reason || review.says(s).join('. ')} Show it`
            }
            aria-pressed={state.seen === s.id}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => review.look(covers ? null : s.id)}
          >
            <span aria-hidden="true">AI</span>
          </button>
        </ContextMenu>
        {word && (
          <span className="mc-ghost-words">
            <ChangePreview deleted={word.from} inserted={word.to} />
          </span>
        )}
      </span>
    );
  });
}

/** On the frame: what the open comment is about, and words as they are suggested. */
export function FrameMarks({ boxes }: { boxes: Box[] }) {
  const [editor, { scene, typing }] = useEditor();
  const [review, state] = useReview();
  const { draft, open, seen, version } = state;
  const about = draft ?? review.thread(open)?.anchor;
  const lit = about?.scene === scene ? (about?.elements ?? []) : [];
  const words =
    typing || (seen !== null && version === 'after')
      ? []
      : inPlay(state).flatMap((s) => s.words.map((word) => ({ ...word, s })));
  const ground = useRef<HTMLDivElement>(null);
  // Words that would lie on others go below them, whichever text they are for, and all stay on the frame.
  useLayoutEffect(() => {
    const all = [...(ground.current?.querySelectorAll<HTMLElement>('.mc-suggested-words') ?? [])];
    const frame = ground.current?.closest('.mc-frame')?.getBoundingClientRect();
    if (!all.length || !frame) return;
    for (const one of all) Object.assign(one.style, { marginTop: '', visibility: '' });
    const rects = all.map((one) => one.getBoundingClientRect());
    const tops = placedApart(rects, frame);
    for (const [i, one] of all.entries()) {
      const to = tops[i]!;
      // The timeline has the ones that find no place.
      if (to === null) one.style.visibility = 'hidden';
      else if (to !== rects[i]!.top) one.style.marginTop = `calc(4px + ${to - rects[i]!.top}px)`;
    }
  });
  return (
    <div ref={ground} className="mc-frame-marks">
      {boxes
        .filter((box) => lit.includes(box.id))
        .map((box) => (
          <span
            key={`${box.id} ${box.copy}`}
            className="mc-outline"
            data-kind="comment"
            style={{
              left: percent(box.x),
              top: percent(box.y),
              width: percent(box.width),
              height: percent(box.height),
            }}
          />
        ))}
      {words
        .filter((word) => word.scene === scene)
        .map(({ element, to, s }) => {
          const box = boxes.find((b) => b.id === element);
          return (
            box && (
              <ContextMenu
                key={`${s.id} ${element}`}
                label="Suggestion"
                groups={suggestionMenu(editor, s)}
              >
                <button
                  type="button"
                  className="mc-suggested-words"
                  style={{
                    left: within(box.x),
                    top: percent(Math.min(0.92, box.y + box.height)),
                    maxWidth: percent(Math.max(0.2, 1 - box.x)),
                  }}
                  onClick={() => review.look(s.id)}
                >
                  <b>AI</b>
                  <span className="dc-sr-only"> suggests: </span>
                  {to ? <ins>{to}</ins> : <span>No words</span>}
                </button>
              </ContextMenu>
            )
          );
        })}
    </div>
  );
}
