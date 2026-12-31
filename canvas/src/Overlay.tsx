// What lies over the frame: outlines, what a press picks, and moving and resizing with the pointer.
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { ContextMenu, Tooltip, type MenuEntry } from '@canvas/design';
import { Hold } from './arranging';
import { turnOf } from './changing';
import { onItsWay, sizing } from './looks';
import { Beside, type BarCommands } from './Beside';
import { drag } from './dragging';
import { useEditor, useReview } from './hooks';
import {
  SIDES,
  fills,
  sizedBy,
  touches,
  whole,
  type Guide,
  type Point,
  type Rect,
  stretches,
} from './placing';
import type { Caption } from './captions';
import { cuesIn } from './captioning';
import { further, insideOf, outsideOf, pressed, wholes } from './picking';
import type { Box } from './protocol';
import { Way } from './Way';
import { RotateCw } from './icons';
import { swing, tilted } from './turning';
import { FrameMarks } from './review/Marks';

const percent = (part: number) => `${part * 100}%`;
const placed = ({ x, y, width, height }: Rect) => ({
  left: percent(x),
  top: percent(y),
  width: percent(width),
  height: percent(height),
});

/** How near things come, in pixels of the screen, before they line up. */
const NEAR = 6;
/** Under this many pixels, handles on the sides leave no room to take hold of the thing itself. */
const SMALL = 56;
/** How far beside a thing the handle that turns it is, in pixels of the screen. */
const TURN = 26;

/** The pointer over a handle, for the way that it pulls. */
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const POINTS: Record<string, number> = { e: 0, se: 1, s: 2, sw: 3, w: 4, nw: 5, n: 6, ne: 7 };
const cursorOf = (side: string, angle: number) =>
  CURSORS[(((POINTS[side]! + Math.round(angle / 45)) % 4) + 4) % 4];

const ARROWS: Record<string, [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** What a drag shows while it lasts. */
interface Doing {
  guides?: Guide[];
  /** The size, in words. */
  says?: string;
  /** A line whose end is pulled, on the frame. */
  line?: [Point, Point];
  /** The box that is drawn to pick what it touches, in parts of the frame. */
  net?: Rect;
}

/** How many pixels of the screen one of the clip is. */
function useScale(ref: RefObject<HTMLElement | null>, width: number) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const element = ref.current!;
    const watch = new ResizeObserver(() => setScale(element.clientWidth / width || 1));
    watch.observe(element);
    return () => watch.disconnect();
  }, [ref, width]);
  return scale;
}

export function Overlay({ groups, bar }: { groups: MenuEntry[][]; bar: BarCommands }) {
  const [editor, state] = useEditor();
  const { clip, elements, playing, typing, marked, scene } = state;
  const [, { seen }] = useReview();
  const [hover, setHover] = useState<string | null>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  const boxes = state.boxes.scene === scene && !playing ? state.boxes.boxes : [];
  const ref = useRef<HTMLDivElement>(null);
  const scale = useScale(ref, clip.width);
  const under = (e: { clientX: number; clientY: number }): Box[] => {
    const r = ref.current!.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height];
    // A line can be thinner than a pointer can hit.
    const [mx, my] = [4 / r.width, 4 / r.height];
    return boxes.filter(
      (b) => x >= b.x - mx && x <= b.x + b.width + mx && y >= b.y - my && y <= b.y + b.height + my,
    );
  };
  /**
   * What fills the frame is behind everything, and counts as the frame itself until it is picked. A video or
   * a picture is something of its own, however large.
   */
  const behind = (box: Box) =>
    fills(box) &&
    !elements.includes(box.id) &&
    !['Film', 'image'].includes(editor.elementOf(box.id)?.name ?? '');
  /** The caption that shows now. */
  const cueNow = (): number | null => {
    const now = (cue: Caption) =>
      cue.at <= editor.time + 0.0005 && editor.time < cue.until - 0.0005;
    const index = cuesIn(state, scene).findLastIndex(now);
    return index < 0 ? null : index;
  };
  /** The caption under the pointer, which lies over everything else. */
  const captionUnder = (e: { clientX: number; clientY: number }): number | null => {
    const area = state.boxes.scene === scene && !playing ? state.boxes.caption : null;
    if (!area) return null;
    const r = ref.current!.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height];
    if (x < area.x || x > area.x + area.width || y < area.y || y > area.y + area.height)
      return null;
    return cueNow();
  };
  const all = editor.elementsOf(scene ?? '');
  /** What a press on this box picks. */
  const meant = (box: Box) => pressed(wholes(box, boxes, all), elements, boxes);
  /** How something that is picked stands on the frame, when it stands at an angle. */
  const leaning = (id: string | undefined) => {
    const [box, ...others] = boxes.filter((box) => box.id === id);
    return box?.stands && !others.length ? tilted({ stands: box.stands }) : null;
  };
  const outline = (id: string, kind: string) => {
    const lean = leaning(id);
    if (lean)
      return [
        <span
          key={`${kind}${id}`}
          className="mc-outline"
          data-kind={kind}
          style={{
            left: percent((lean.x - lean.width / 2) / clip.width),
            top: percent((lean.y - lean.height / 2) / clip.height),
            width: percent(lean.width / clip.width),
            height: percent(lean.height / clip.height),
            rotate: `${lean.angle}deg`,
          }}
        />,
      ];
    return boxes
      .filter((box) => box.id === id)
      .map((box) => (
        <span
          key={`${kind}${id}${box.copy}`}
          className="mc-outline"
          data-kind={kind}
          style={placed(box)}
        />
      ));
  };
  const around = (id: string) => whole(boxes.filter((box) => box.id === id));
  const typed = typing !== null && around(typing);
  // While words are typed, the frame gets the presses on them and the canvas all others.
  const hole = typed && {
    l: percent(Math.max(0, typed.x - 0.02)),
    r: percent(Math.min(1, typed.x + Math.max(typed.width + 0.02, 0.2))),
    t: percent(Math.max(0, typed.y - 0.01)),
    b: percent(Math.min(1, typed.y + typed.height + 0.01)),
  };

  /** Follow a press that holds what is picked. `go` shows how far it has come. */
  const hold = (
    e: PointerEvent,
    go: (hold: Hold, by: Point, event: globalThis.PointerEvent, near: number) => Doing,
    press?: () => void,
  ) => {
    let held: Hold | null = null;
    const over = (then?: 'drop' | 'cancel') => {
      // A handle is no place for the keys, and the next ones are for what it changed.
      document.getElementById('mc-frame')?.focus({ preventScroll: true });
      if (then) void held?.[then]();
      setDoing(null);
    };
    void editor.nudges.rest();
    drag(e, {
      move: (dx, dy, event) => {
        // The frame says how a thing is drawn a moment after it is picked.
        held ??= Hold.of(editor);
        const by = { x: dx / scale, y: dy / scale };
        if (held) setDoing(go(held, by, event, event.altKey ? 0 : NEAR / scale));
      },
      drop: () => over('drop'),
      cancel: () => over('cancel'),
      press: () => {
        over();
        press?.();
      },
    });
  };

  /** Draw a box that picks what it touches. */
  const net = (e: PointerEvent, press: () => void) => {
    const r = ref.current!.getBoundingClientRect();
    const from = { x: (e.clientX - r.x) / r.width, y: (e.clientY - r.y) / r.height };
    let caught: string[] = [];
    drag(e, {
      move: (dx, dy) => {
        const [w, h] = [dx / r.width, dy / r.height];
        const box = {
          x: Math.min(from.x, from.x + w),
          y: Math.min(from.y, from.y + h),
          width: Math.abs(w),
          height: Math.abs(h),
        };
        const near = boxes.filter((b) => !fills(b) && touches(b, box));
        const hit = new Set(near.map(({ id }) => id));
        // A group whose parts are picked would only be in the way of them.
        const holders = new Set(all.filter(({ id }) => hit.has(id)).map(({ parent }) => parent));
        const loose = near.filter(({ id }) => !holders.has(id));
        caught = [...new Set(loose.map((b) => wholes(b, boxes, all)[0]!))];
        setDoing({ net: box });
      },
      drop: () => {
        setDoing(null);
        editor.select(caught);
      },
      cancel: () => setDoing(null),
      press,
    });
  };

  /** The whole that the part which is picked was reached from. */
  const came = useRef<string>(undefined);
  /** Pick a part of something. One that the scene draws in several places changes in all of them. */
  const go = (id: string, from?: string) => {
    came.current = from ?? came.current;
    editor.select([id]);
    // The panel on the right says it too.
    const panel = document.querySelector('.mc-properties');
    if (!panel && boxes.filter((box) => box.id === id).length > 1)
      editor.say('The scene draws this part several times, and a change goes to all of them.');
  };
  const press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const caption = captionUnder(e);
    if (caption !== null) return editor.pickCue(caption);
    const here = under(e);
    const top = here.at(-1);
    if (e.shiftKey && top && !behind(top)) return editor.toggleElement(meant(top));
    if (!top || (behind(top) && !here.some(({ id }) => elements.includes(id))))
      return net(e, () => {
        if (e.shiftKey) return;
        editor.select([]);
      });
    // What is picked moves by a press on any part of it, also under something else.
    const mine = here.some(({ id }) => elements.includes(id));
    const chain = wholes(top, boxes, all);
    const whole = pressed(chain, elements, boxes);
    came.current = chain[chain.indexOf(whole) - 1];
    if (!mine) editor.select([whole]);
    if (!editor.editable) return;
    hold(
      e,
      (held, by, event, near) => {
        // With Shift it goes straight across or straight down.
        const way = event.shiftKey
          ? Math.abs(by.x) > Math.abs(by.y)
            ? { x: by.x, y: 0 }
            : { x: 0, y: by.y }
          : by;
        return { guides: held.move(way, near) };
      },
      () => {
        if (!mine) return;
        if (elements.length > 1 || !elements.includes(whole)) editor.select([whole]);
      },
    );
  };

  /** Go into the only thing that is picked, out of it again, or to the next part of the same whole. */
  const step = (e: KeyboardEvent): string | undefined => {
    const [one] = elements;
    if (one === undefined || elements.length > 1 || e.altKey || e.ctrlKey || e.metaKey) return;
    if (playing || typing) return;
    const outer = outsideOf(one, boxes, all, came.current);
    if (e.key === 'Enter') return e.shiftKey ? outer : insideOf(one, boxes, all)[0];
    if (e.key !== 'Tab' || outer === undefined) return;
    const parts = insideOf(outer, boxes, all);
    return parts[parts.indexOf(one) + (e.shiftKey ? -1 : 1)];
  };
  /** With something picked, the arrow keys move it, and otherwise the playhead. */
  const nudge = (e: KeyboardEvent) => {
    const to = step(e);
    if (to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      return go(to, e.key === 'Enter' && !e.shiftKey ? elements[0] : undefined);
    }
    const [x, y] = ARROWS[e.key] ?? [0, 0];
    if ((!x && !y) || !elements.length || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!editor.editable || playing || typing) return;
    e.preventDefault();
    e.stopPropagation();
    const by = e.shiftKey ? 10 : 1;
    editor.nudges.go(x * by, y * by);
  };

  const [one] = elements.length === 1 ? elements : [];
  const element = one === undefined ? undefined : editor.elementOf(one);
  const several = elements.length > 1;
  const box = typing
    ? null
    : several
      ? whole(boxes.filter(({ id }) => elements.includes(id)))
      : one !== undefined
        ? around(one)
        : null;
  const drawn = state.drawn.find(({ id }) => id === one);
  const sized =
    box && editor.editable && !doing?.net
      ? several
        ? // Halfway through a move, only the frame knows how large it all is.
          onItsWay(editor, state)
          ? null
          : sizing(editor, state)
        : sizedBy(element, editor.elementsOf(scene ?? ''), drawn)
      : null;
  const turned = one !== undefined && turnOf(editor.trackOf(one)) !== 0;
  const lean = several ? null : leaning(one);
  /** What the handles are around, in the pixels of the frame. */
  const stands =
    lean ??
    (box && {
      x: (box.x + box.width / 2) * clip.width,
      y: (box.y + box.height / 2) * clip.height,
      width: box.width * clip.width,
      height: box.height * clip.height,
      angle: 0,
    });
  const [wide, high] = stands ? [stands.width * scale, stands.height * scale] : [0, 0];
  /** A place beside its middle, along its own sides: 1 is the right or the lower one. `out` is on the screen. */
  const at = (right: number, low: number, out = 0) => {
    const { x, y, width, height, angle } = stands!;
    const by = swing({ x: (right * width) / 2 + out / scale, y: (low * height) / 2 }, angle);
    return { left: percent((x + by.x) / clip.width), top: percent((y + by.y) / clip.height) };
  };
  // The scene can be drawn anew while a turn is held, so it goes from where the press was.
  const turnable =
    box && !typing && !playing && !doing?.net && sized !== 'ends' && Hold.of(editor)?.turns;
  /** On the right, or on the left where the frame ends there. */
  const outward =
    stands && parseFloat(at(1, 0, TURN).left) > 100 && parseFloat(at(-1, 0, -TURN).left) > 0
      ? -1
      : 1;
  const sides = SIDES.filter((side) => {
    // What a chart draws can only be shown larger as a whole while it is turned.
    if (turned && side.length === 1 && !(element && stretches(element))) return false;
    if ((sized === 'free' || sized === 'crop') && side.length === 1)
      return (side === 'n' || side === 's' ? wide : high) >= SMALL;
    if (sized === 'words' && (side === 'e' || side === 'w')) return wide >= 24;
    if (side.length === 1) return false;
    return side === 'se' || (wide >= 24 && high >= 24);
  });
  const size = (by: Rect) => `${Math.round(by.width)} × ${Math.round(by.height)}`;
  return (
    <>
      <ContextMenu
        label={elements.length ? 'This element' : 'This scene'}
        groups={groups}
        onOpen={(opening) => {
          if (opening.byKeys) return;
          const at = { clientX: opening.x, clientY: opening.y };
          const caption = captionUnder(at);
          if (caption !== null) return editor.pickCue(caption);
          const top = under(at).at(-1);
          if (!top || behind(top)) editor.select([]);
          else if (!elements.includes(meant(top))) editor.select([meant(top)]);
        }}
      >
        <div
          ref={ref}
          id="mc-frame"
          className="mc-overlay"
          role="application"
          aria-label="Scene. Pick elements from the timeline with the keyboard, and move them with the arrow keys."
          tabIndex={0}
          data-over={hover ? '' : undefined}
          style={
            hole
              ? {
                  clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${hole.l} ${hole.t}, ${hole.r} ${hole.t}, ${hole.r} ${hole.b}, ${hole.l} ${hole.b}, ${hole.l} ${hole.t})`,
                }
              : undefined
          }
          onPointerMove={(e) => {
            const top = captionUnder(e) === null ? under(e).at(-1) : undefined;
            setHover(top && !behind(top) ? meant(top) : null);
          }}
          onPointerLeave={() => setHover(null)}
          onPointerDown={press}
          onKeyDown={nudge}
          onDoubleClick={(e) => {
            const caption = captionUnder(e);
            if (caption !== null) return void editor.typeCue(caption);
            const top = under(e).at(-1);
            // A press on the background is on the scene. Two of them pick it, to give it a color.
            if (top && behind(top)) editor.select([top.id]);
            else if (top && editor.elementOf(top.id)?.text) editor.startTyping(top.id, top.copy);
            else if (top) {
              const chain = wholes(top, boxes, all);
              const inner = further(chain, elements);
              if (!elements.includes(inner)) go(inner, chain[chain.indexOf(inner) - 1]);
              if (inner === top.id) editor.startTyping(top.id, top.copy);
            }
          }}
        >
          {marked?.scene === scene && marked.elements.flatMap((id) => outline(id, 'claude'))}
          {hover && !doing && !elements.includes(hover) && outline(hover, 'hover')}
          {!typing && elements.flatMap((id) => outline(id, 'picked'))}
          {!typing && state.cue !== null && state.cue === cueNow() && state.boxes.caption && (
            <span className="mc-outline" data-kind="picked" style={placed(state.boxes.caption)} />
          )}
          {doing?.net && <span className="mc-net" style={placed(doing.net)} />}
          {doing?.line && (
            <svg className="mc-pulled" viewBox={`0 0 ${clip.width} ${clip.height}`}>
              <line
                x1={doing.line[0].x}
                y1={doing.line[0].y}
                x2={doing.line[1].x}
                y2={doing.line[1].y}
              />
            </svg>
          )}
          {doing?.guides?.map(({ way, at, from, to }) => (
            <span
              key={way}
              className="mc-guide"
              data-way={way}
              style={
                way === 'down'
                  ? {
                      left: percent(at / clip.width),
                      top: percent(from / clip.height),
                      height: percent((to - from) / clip.height),
                    }
                  : {
                      top: percent(at / clip.height),
                      left: percent(from / clip.width),
                      width: percent((to - from) / clip.width),
                    }
              }
            />
          ))}
        </div>
      </ContextMenu>
      {box && (sized || turnable) && (
        // The keyboard has the fields on the right for the same.
        <div
          className="mc-handles"
          aria-hidden="true"
          data-small={(high < SMALL / 2 && !lean) || undefined}
        >
          {turnable && (
            <Tooltip content="Turn, with Shift in steps of 15°" side="top">
              <span
                className="mc-turner"
                style={at(outward, 0, outward * TURN)}
                onPointerDown={(e) => {
                  const r = ref.current!.getBoundingClientRect();
                  const from = { x: (e.clientX - r.x) / scale, y: (e.clientY - r.y) / scale };
                  hold(e, (held, by, event) => {
                    const to = { x: from.x + by.x, y: from.y + by.y };
                    const now = held.turn(from, to, !event.altKey, event.shiftKey);
                    return { says: now === null ? undefined : `${now}°` };
                  });
                }}
              >
                <RotateCw size={12} aria-hidden="true" />
              </span>
            </Tooltip>
          )}
          {!sized
            ? null
            : sized === 'ends'
              ? drawn!.ends!.map(([x, y], end) => (
                  <span
                    key={end}
                    className="mc-handle"
                    data-side="end"
                    style={{ left: percent(x / clip.width), top: percent(y / clip.height) }}
                    onPointerDown={(e) =>
                      hold(e, (held, by, event) => ({
                        line: held.pull(end as 0 | 1, by, event.shiftKey) ?? undefined,
                      }))
                    }
                  />
                ))
              : sides.map((side) => (
                  <span
                    key={side}
                    className="mc-handle"
                    data-side={side}
                    style={{
                      ...at(
                        side.includes('w') ? -1 : side.includes('e') ? 1 : 0,
                        side.includes('n') ? -1 : side.includes('s') ? 1 : 0,
                      ),
                      ...(lean && side.length === 1 && { rotate: `${lean.angle}deg` }),
                      cursor: cursorOf(side, lean?.angle ?? 0),
                    }}
                    onPointerDown={(e) =>
                      hold(e, (held, by, event, near) => {
                        const { guides, to } = held.resize(side, by, near, event.shiftKey);
                        return { guides, says: to ? size(to) : undefined };
                      })
                    }
                  />
                ))}
          {doing?.says && (
            <span
              className="mc-size"
              style={{ left: percent(box.x + box.width / 2), top: percent(box.y + box.height) }}
            >
              {doing.says}
            </span>
          )}
        </div>
      )}
      {box && !several && drawn && editor.editable && !doing && (
        <Way
          id={one!}
          drawn={drawn}
          box={{
            x: box.x * clip.width,
            y: box.y * clip.height,
            width: box.width * clip.width,
            height: box.height * clip.height,
          }}
          scale={scale}
        />
      )}
      <FrameMarks boxes={boxes} />
      {!doing && !typing && seen === null && boxes.some(({ id }) => elements.includes(id)) && (
        <Beside boxes={boxes} commands={bar} />
      )}
    </>
  );
}
