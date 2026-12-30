import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  CommandDropdown,
  ContextMenu,
  IconButton,
  offer,
  Tooltip,
  type MenuEntry,
} from '@canvas/design';
import { beginsOf, CUT, HOWS } from './begins';
import { cuesIn, looksRight, removeCue, timeCue } from './captioning';
import { cueName } from './CaptionsView';
import { retime, type Caption } from './captions';
import {
  keysOf,
  properties,
  timelineOf,
  type Clip,
  type Key,
  type Scene,
  type Track,
} from './clip';
import { drag } from './dragging';
import type { Draft, Editor } from './editor';
import { FilmBars } from './FilmBars';
import { endOf, piecesOf } from './films';
import { useEditor, useKeptNumber, useTime } from './hooks';
import { Blend, Check, Trash2, ZoomIn, ZoomOut } from './icons';
import { ms } from './json';
import { called, propertyOf } from './names';
import { CommentLane, Ghosts, WholeMarks } from './review/Marks';
import { Marks } from './RowsView';
import { filesOf, isChart } from './rows';
import { AddSound, Sounds, rowsOfSounds } from './SoundsView';
import type { Element } from './studio';
import {
  clock,
  inSeconds,
  lengthOf,
  moving,
  onFrame,
  presence,
  shiftedAll,
  snap,
  spans,
} from './timing';

/** How near, in pixels, something dragged jumps to something else. */
const REACH = 6;
/** The shortest a scene can be made by dragging. */
const SHORTEST = 0.2;

const percent = (part: number) => `${part * 100}%`;

/** Round steps for the marks along a time, so that they are at least `gap` pixels apart. */
function marks(length: number, width: number, gap = 56): number[] {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find((s) => (s / length) * width >= gap) ?? 600;
  return Array.from({ length: Math.floor(length / step + 0.001) + 1 }, (_, i) => ms(i * step));
}

/** Follow the pointer along a time: a press moves the playhead, and so does a drag. */
function scrub(e: PointerEvent<HTMLElement>, length: number, to: (time: number) => void) {
  // A press in a menu of something on the track comes here too, though the menu is not on it.
  if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
  const r = e.currentTarget.getBoundingClientRect();
  const at = (x: number) => to(Math.min(1, Math.max(0, (x - r.x) / r.width)) * length);
  at(e.clientX);
  drag(e, { move: (_dx, _dy, event) => at(event.clientX), drop: () => {}, cancel: () => {} });
}

interface SoundMenus {
  forSound: MenuEntry[][];
  adding: MenuEntry[][];
}

/** Between two scenes: how the second one takes over. */
function Joint({ scene, at, on }: { scene: Scene; at: number; on: boolean }) {
  const [editor] = useEditor();
  const begins = beginsOf(scene);
  const says = HOWS.find(([how]) => how === begins?.with)?.[1] ?? CUT;
  const label = `How “${scene.name}” begins`;
  const groups = [
    [
      {
        ...offer('begins.cut', CUT, () => editor.beginWith(scene.id, null)),
        checked: !begins,
        enabled: editor.editable,
      },
      ...HOWS.map(([how, title]) => ({
        ...offer(`begins.${how}`, title, () => editor.beginWith(scene.id, how)),
        checked: begins?.with === how,
        enabled: editor.editable,
      })),
    ],
  ];
  return (
    <span
      className="mc-joint"
      data-has={begins ? '' : undefined}
      data-on={on || undefined}
      style={{ left: percent(at) }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <ContextMenu label={label} groups={groups}>
        <span>
          <CommandDropdown
            align="center"
            label={label}
            tip={`${label}: ${says}`}
            disabled={!editor.editable}
            groups={groups}
            trigger={
              <button type="button" aria-label={`${label}: ${says}`}>
                <Blend size={12} aria-hidden="true" />
              </button>
            }
          />
        </span>
      </ContextMenu>
    </span>
  );
}

/** With more scenes than this, their row is as long as they need: so many pixels each. */
const MANY = 12;
const ROOM = 88;

/** The whole clip, scene by scene, and its sounds. */
function Whole({ forSound, adding, forScene }: SoundMenus & { forScene: MenuEntry[][] }) {
  const [editor, state] = useEditor();
  const { clip, scene, claude, marked } = state;
  /** How long the strip is while an edge is dragged, so that it does not move under the pointer. */
  const [held, setHeld] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const along = useRef<HTMLDivElement>(null);
  const all = spans(clip.scenes);
  const now = lengthOf(clip.scenes);
  const total = Math.max(now, held ?? 0) || 1;
  const here = all.find((span) => span.scene.id === scene);
  const head = useTime<HTMLSpanElement>((element, at) => {
    element.style.left = percent(((here?.start ?? 0) + at) / total);
    element.hidden = !here;
  });
  const stretch = (e: PointerEvent, id: string, seconds: number) => {
    e.stopPropagation();
    if (!editor.editable) return;
    const { width, right } = strip.current!.getBoundingClientRect();
    /** What the end of the clip is moved by while the pointer waits at the edge of the window. */
    let more = 0;
    let latest: globalThis.PointerEvent | null = null;
    const atEnd = all.at(-1)?.scene.id === id;
    const last = Math.max(
      0,
      ...Object.values((timelineOf(clip, id).tracks ?? {}) as Record<string, Track>).map(
        (track) => moving(track)?.[1] ?? 0,
      ),
    );
    const from = e.clientX;
    const move = (event: globalThis.PointerEvent) => {
      latest = event;
      setHeld(now);
      const free = Math.max(SHORTEST, seconds + ((event.clientX - from) / width) * now + more);
      const near = [Math.round(free * 2) / 2, last].filter((at) => at >= SHORTEST);
      const [to, jumped] = event.altKey ? [free, true] : snap(free, near, (REACH / width) * now);
      const even = jumped ? to : Math.round(to * 10) / 10;
      editor.drag({
        length: { scene: id, seconds: Math.max(SHORTEST, onFrame(even, clip.fps)) },
      });
    };
    // The last scene ends where the window does, so it goes on growing while the pointer is there.
    const grow = setInterval(() => {
      if (!atEnd || !latest || latest.clientX < right - 4 || latest.clientX <= from) return;
      more += Math.max(0.1, now / 60);
      move(latest);
    }, 100);
    drag(e, {
      move: (_dx, _dy, event) => move(event),
      drop: () => {
        clearInterval(grow);
        editor.drop();
        setHeld(null);
      },
      cancel: () => {
        clearInterval(grow);
        editor.cancelDrag();
        setHeld(null);
      },
    });
  };
  const least = all.length * ROOM;
  // The scene in sight is in sight here too.
  useEffect(() => {
    const row = along.current!;
    const own = row.querySelector<HTMLElement>('.mc-span[data-on]');
    if (!own || !row.hasAttribute('data-long')) return;
    const track = strip.current!;
    const left = own.offsetLeft - (row.clientWidth - track.offsetLeft - own.offsetWidth) / 2;
    const [from, to] = [row.scrollLeft, row.scrollLeft + row.clientWidth - track.offsetLeft];
    if (own.offsetLeft < from || own.offsetLeft + own.offsetWidth > to) row.scrollLeft = left;
  }, [scene]);
  return (
    <div
      ref={along}
      className="mc-along"
      data-long={all.length > MANY || undefined}
      style={{ ['--mc-least' as string]: `${least}px` }}
    >
      <div className="mc-line mc-whole">
        <span className="mc-line-label">
          Clip
          <AddSound groups={adding} />
        </span>
        <div
          ref={strip}
          className="mc-line-track"
          onPointerDown={(e) => {
            // A press on a scene is about that scene, and not about a sound of the clip any more.
            if (editor.getState().sound !== null) editor.select([]);
            scrub(e, total, (time) => editor.goTo(Math.min(time, now)));
          }}
        >
          {all.map(({ scene: { id, name, seconds }, start }, i) => (
            <ContextMenu
              key={id}
              label={name}
              groups={forScene}
              onOpen={() => {
                editor.pickScene(id);
              }}
            >
              <div
                className="mc-span"
                data-on={id === scene || undefined}
                data-joint={i > 0 || undefined}
                data-claude={claude?.scene === id || marked?.scene === id || undefined}
                style={{ left: percent(start / total), width: percent(seconds / total) }}
              >
                <span className="mc-span-name">{name}</span>
                <span className="mc-span-length">{inSeconds(seconds)}</span>
                <span
                  className="mc-edge"
                  data-side="end"
                  onPointerDown={(e) => stretch(e, id, seconds)}
                />
              </div>
            </ContextMenu>
          ))}
          {all.slice(1).map(({ scene: it, start }) => (
            <Joint key={it.id} scene={it} at={start / total} on={it.id === scene} />
          ))}
          <WholeMarks total={total} />
          <Marks total={total} />
          <span ref={head} className="mc-head" aria-hidden="true" />
        </div>
      </div>
      <Sounds total={total} forSound={forSound} adding={adding} />
    </div>
  );
}

interface Row {
  id: string;
  name: string;
  element: Element | undefined;
  track: Track | undefined;
  /** How many of the rows above it are what it is a part of. */
  depth: number;
}

/** The elements that have something to show here: those with an id of their own, or a track. */
function rowsOf(editor: Editor, elements: Element[], tracks: Record<string, Track>): Row[] {
  const said = elements.filter((e) => e.pinned || tracks[e.id] || e.texts.length);
  const known = new Set(elements.map((e) => e.id));
  const picked = editor
    .getState()
    .elements.filter((id) => known.has(id) && !said.some((e) => e.id === id));
  const shown = elements.filter((e) => said.includes(e) || picked.includes(e.id));
  const lost = Object.keys(tracks).filter((id) => !known.has(id));
  const depths = new Map<string, number>();
  const above = (id: string | null | undefined): number =>
    id ? (depths.get(id) ?? above(elements.find((e) => e.id === id)?.parent)) : 0;
  for (const { id, parent } of shown) depths.set(id, above(parent) + 1);
  return [
    ...shown.map((element) => ({
      depth: depths.get(element.id)! - 1,
      id: element.id,
      name: called(element, element.id, editor.getState().clip),
      element,
      track: tracks[element.id],
    })),
    ...lost.map((id) => ({
      depth: 0,
      id,
      name: called(undefined, id),
      element: undefined,
      track: tracks[id],
    })),
  ];
}

/**
 * About how many rows the scene with the most of them has. The timeline is no higher than that needs, and
 * has the same height in every scene. It goes by twos, so that the picture seldom moves for something new.
 */
function mostRows(clip: Clip): number {
  const counts = Object.entries(clip.code).map(([scene, code]) => {
    const { tracks } = timelineOf(clip, scene);
    const ids = Array.from(code.matchAll(/data-dc-id="([^"]+)"/g), ([, id]) => id!);
    return new Set([...ids, ...Object.keys(tracks ?? {})]).size;
  });
  const captions = Object.keys(clip.captions).length ? 1 : 0;
  return 2 * Math.ceil((Math.max(2, ...counts) + captions + 1) / 2);
}

/** Which part of the scene the timeline shows, when it is zoomed in. Drag it to see another one. */
function Pan({
  scale,
  from,
  onPan,
}: {
  scale: number;
  from: number;
  onPan: (from: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  return (
    <div className="mc-line mc-pan">
      <span />
      <div ref={bar} className="mc-pan-track">
        <span
          role="scrollbar"
          aria-label="Part of the scene that shows"
          aria-orientation="horizontal"
          aria-controls="mc-timeline-rows"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((from / (1 - 1 / scale)) * 100)}
          tabIndex={0}
          style={{ left: percent(from), width: percent(1 / scale) }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const { width } = bar.current!.getBoundingClientRect();
            drag(e, {
              move: (dx) => onPan(from + dx / width),
              drop: () => {},
              cancel: () => onPan(from),
            });
          }}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            e.stopPropagation();
            onPan(from + by / scale / 4);
          }}
        />
      </div>
    </div>
  );
}

const withKeys = (track: Track, property: string, keys: Key[]): Track => ({
  ...track,
  [property]: [...keys].sort((a, b) => a[0] - b[0]),
});

/** The scene in the preview, element by element. */
function Detail({ groups }: { groups: MenuEntry[][] }) {
  const [editor, state] = useEditor();
  const { clip, scene, elements: picked, compiled, marked, claude } = state;
  const body = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  /** Where what is dragged has jumped to. */
  const [guide, setGuide] = useState<number | null>(null);
  /** What can be done to the keyframes or the caption that a right-click was on. */
  const [own, setOwn] = useState<{
    label: string;
    groups?: MenuEntry[][];
    before?: MenuEntry[];
  } | null>(null);
  const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 1;
  const timeline = scene === null ? undefined : timelineOf(clip, scene);
  const tracks = (timeline?.tracks ?? {}) as Record<string, Track>;
  const elements = scene === null ? [] : (compiled[scene]?.elements ?? []);
  const rows = rowsOf(editor, elements, tracks);
  const lead = picked.length === 1 ? picked[0] : undefined;
  const there = rows.some((row) => row.id === lead);
  // What was picked on the scene, or just added to it, can be far down here.
  useEffect(() => {
    if (there)
      body.current?.querySelector('.mc-row[data-on]')?.scrollIntoView({ block: 'nearest' });
  }, [lead, there]);
  const { scale, from } = editor.zoomed();
  const [wide, setWide] = useState(700);
  useEffect(() => {
    // In steps, so that a window that is made larger does not draw this again for every pixel.
    const watch = new ResizeObserver(([entry]) =>
      setWide(Math.max(100, Math.round(entry!.contentRect.width / 100) * 100)),
    );
    watch.observe(ruler.current!);
    return () => watch.disconnect();
  }, []);
  const ticks = useMemo(() => marks(length, wide), [length, wide]);
  const head = useTime<HTMLSpanElement>((element, at) => {
    element.style.left = percent(at / length);
    // What shows goes along with the playhead, a page at a time.
    const { scale, from } = editor.zoomed();
    const far = at / length;
    if (scale > 1 && editor.getState().playing && (far < from || far > from + 1 / scale))
      editor.panTimeline(far);
  });
  const touched = (id: string) =>
    (marked?.scene === scene && marked.elements.includes(id)) ||
    (claude?.scene === scene && !!claude.elements?.includes(id)) ||
    undefined;

  /** Drag a time of the scene. `change` says what would be, `by` seconds later. */
  const haul = (
    e: PointerEvent,
    grabbed: number,
    others: number[],
    change: (by: number) => Draft,
    press?: () => void,
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (!editor.editable || scene === null) return press?.();
    const width = ruler.current!.getBoundingClientRect().width;
    const near = [0, length, editor.time, ...others];
    drag(e, {
      press,
      move: (dx, _dy, event) => {
        const free = grabbed + (dx / width) * length;
        const [to, jumped] = event.altKey
          ? [free, false]
          : snap(free, near, (REACH / width) * length);
        setGuide(jumped ? to : null);
        editor.drag(change(onFrame(to, clip.fps) - grabbed));
      },
      drop: () => {
        setGuide(null);
        editor.release();
      },
      cancel: () => {
        setGuide(null);
        editor.cancelDrag();
      },
    });
  };

  const lined = (ids: string[] = []) =>
    Object.entries(tracks)
      .filter(([id]) => !ids.includes(id))
      .flatMap(([, track]) => times(track));
  /** Drag some times of these elements, whose tracks `change` gives. */
  const pull = (
    e: PointerEvent,
    grabbed: number,
    ids: string[],
    change: (by: number) => Record<string, Track | null>,
    press?: () => void,
  ) =>
    haul(
      e,
      grabbed,
      lined(ids),
      (by) => ({ tracks: scene === null ? {} : { [scene]: change(by) } }),
      press,
    );

  const pick = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, id: string) =>
    e.shiftKey || e.metaKey || e.ctrlKey ? editor.toggleElement(id) : editor.select([id]);

  /** A move of the arrow keys along the names. */
  const along = (e: KeyboardEvent<HTMLElement>, index: number, id: string) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (by) {
      e.preventDefault();
      const next = rows[index + by];
      if (!next) return;
      editor.select(e.shiftKey ? [...new Set([...picked, next.id])] : [next.id]);
      const labels = body.current?.querySelectorAll<HTMLElement>('.mc-line-label[aria-selected]');
      labels?.[index + by]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // What has no words to type is picked.
      if (editor.elementOf(id)?.texts.length) editor.startTyping(id);
      else editor.select([id]);
    } else if (e.key === ' ' && !picked.includes(id)) {
      e.preventDefault();
      editor.select([id]);
    }
  };

  /** Keyframes of a track at one moment, as one diamond. */
  const diamond = (
    row: Row,
    at: number,
    names: string[],
    label: string,
    index: number,
  ): ReactNode => {
    const track = row.track!;
    const move = (by: number): Record<string, Track> => {
      const to = Math.min(length, Math.max(0, at + by));
      let next = track;
      for (const name of names) {
        const keys = keysOf(track, name);
        const mine = keys.filter((key) => key[0] === at);
        // One that it lands on makes way.
        const rest = keys.filter((key) => key[0] !== at && Math.abs(key[0] - to) > 0.0005);
        next = withKeys(next, name, [
          ...rest,
          ...mine.map(([, ...value]) => [ms(to), ...value] as Key),
        ]);
      }
      return { [row.id]: next };
    };
    const remove = () => {
      let next = track;
      for (const name of names)
        next = withKeys(
          next,
          name,
          keysOf(track, name).filter((key) => key[0] !== at),
        );
      void editor.setTrack(row.id, next);
    };
    return (
      <button
        // Not its time, or it would lose the keys' focus when it moves.
        key={`${label}${index}`}
        type="button"
        className="mc-key"
        aria-label={`${label} at ${inSeconds(at)}`}
        tabIndex={picked.includes(row.id) ? 0 : -1}
        style={{ left: percent(at / length) }}
        onPointerDown={(e) =>
          pull(e, at, [], move, () => {
            if (!picked.includes(row.id)) editor.select([row.id]);
            editor.seek(at);
          })
        }
        onContextMenu={() =>
          setOwn({
            label: 'This keyframe',
            groups: [
              [
                offer('key.delete', 'Delete keyframe', remove, {
                  icon: <Trash2 size={16} aria-hidden="true" />,
                  enabled: editor.editable,
                }),
              ],
            ],
          })
        }
        onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (by) {
            e.preventDefault();
            e.stopPropagation();
            void editor.setTracks(move(onFrame(at + by / clip.fps, clip.fps) - at));
          } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            e.stopPropagation();
            remove();
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            editor.seek(at);
          }
        }}
      />
    );
  };

  const bar = (row: Row): ReactNode => {
    const { id, track } = row;
    const { from, to, enter, exit } = presence(track, length);
    const ids = picked.includes(id) ? picked : [id];
    const one = (next: Track) => ({ [id]: next });
    const names = properties(track);
    const moments = [...new Set(names.flatMap((name) => keysOf(track, name).map(([at]) => at)))];
    const wide = Math.max(to - from, 0.001);
    // What comes part by part is there once its last part is.
    const file = row.element && isChart(row.element) ? filesOf(row.element)[0] : undefined;
    const lines = file ? (clip.rows[`data/${file}`]?.trim().split('\n').length ?? 1) - 1 : 0;
    const comes = enter
      ? Math.min(wide, enter.dur + (enter.stagger ?? 0) * Math.max(0, lines - 1))
      : 0;
    const diamonds = moments.map((at, index) =>
      diamond(
        row,
        at,
        names.filter((n) => keysOf(track, n).some((k) => k[0] === at)),
        `Keyframe of ${row.name}`,
        index,
      ),
    );
    if (track && piecesOf(track).length)
      return (
        <>
          <FilmBars
            track={track}
            length={length}
            media={state.media}
            picked={picked.length === 1 && picked[0] === id ? state.piece : null}
            claude={touched(id)}
            pull={(e, grabbed, change, press) =>
              pull(e, grabbed, [id], (by) => one(change(by)), press)
            }
            pick={(e, piece) =>
              e.shiftKey || e.metaKey || e.ctrlKey ? pick(e, id) : editor.select([id], piece)
            }
          />
          {diamonds}
        </>
      );
    return (
      <>
        <div
          className="mc-bar"
          data-still={!track || undefined}
          data-claude={touched(id)}
          style={{ left: percent(from / length), width: percent(wide / length) }}
          onPointerDown={(e) => {
            const range = moving(track);
            const press = () => pick(e, id);
            if (e.button === 0 && !picked.includes(id) && !(e.shiftKey || e.metaKey || e.ctrlKey))
              editor.select([id]);
            if (!range) {
              e.stopPropagation();
              return press();
            }
            pull(
              e,
              range[0],
              ids,
              (by) => shiftedAll(ids, (each) => tracks[each], by, length),
              press,
            );
          }}
        >
          {enter && (
            <span className="mc-ramp" data-side="in" style={{ width: percent(comes / wide) }} />
          )}
          {exit && (
            <span className="mc-ramp" data-side="out" style={{ width: percent(exit.dur / wide) }} />
          )}
          <span
            className="mc-edge"
            data-side="start"
            onPointerDown={(e) =>
              pull(e, from, [id], (by) => {
                const at = ms(Math.min(Math.max(0, from + by), to));
                return one({ ...track, enter: { dur: 0, preset: 'cut', ...enter, at } });
              })
            }
          />
          <span
            className="mc-edge"
            data-side="end"
            onPointerDown={(e) =>
              pull(e, to, [id], (by) => {
                const end = Math.min(length, Math.max(from, to + by));
                const dur = Math.min(exit?.dur ?? 0, end);
                // At the very end it stays until the scene is over.
                if (!exit && end >= length) return one({ ...track });
                return one({ ...track, exit: { preset: 'cut', ...exit, dur, at: ms(end - dur) } });
              })
            }
          />
          {enter && enter.dur > 0 && (
            <span
              className="mc-turn"
              style={{ left: percent(enter.dur / wide) }}
              onPointerDown={(e) =>
                pull(e, enter.at + enter.dur, [id], (by) =>
                  one({ ...track, enter: { ...enter, dur: ms(Math.max(0.05, enter.dur + by)) } }),
                )
              }
            />
          )}
          {exit && exit.dur > 0 && (
            <span
              className="mc-turn"
              style={{ left: percent(1 - exit.dur / wide) }}
              onPointerDown={(e) =>
                pull(e, exit.at, [id], (by) => {
                  const end = exit.at + exit.dur;
                  const at = ms(Math.min(end - 0.05, Math.max(0, exit.at + by)));
                  return one({ ...track, exit: { ...exit, at, dur: ms(end - at) } });
                })
              }
            />
          )}
        </div>
        {diamonds}
      </>
    );
  };

  const cues = cuesIn(state, scene);
  /** A caption of the scene, which is dragged and trimmed as everything else here. */
  const caption = (cue: Caption, index: number): ReactNode => {
    const { language } = state;
    const reshape = (part: 'whole' | 'start' | 'end', to: number): Draft => {
      return { caption: { language, was: cue, now: retime(cues, index, part, to, length) } };
    };
    const others = [
      ...lined(),
      ...cues.flatMap((other) => (other === cue ? [] : [other.at, other.until])),
    ];
    const grab = (e: PointerEvent, part: 'start' | 'end') =>
      haul(e, part === 'start' ? cue.at : cue.until, others, (by) =>
        reshape(part, (part === 'start' ? cue.at : cue.until) + by),
      );
    const show = () => {
      editor.seek(cue.at);
      editor.pickCue(index);
    };
    return (
      <button
        key={index}
        type="button"
        className="mc-bar mc-cue"
        data-on={state.cue === index || undefined}
        data-check={cue.check || undefined}
        aria-label={`Caption: ${cueName(cue)}${cue.check ? ', to check' : ''}`}
        tabIndex={index === (state.cue ?? 0) ? 0 : -1}
        style={{ left: percent(cue.at / length), width: percent((cue.until - cue.at) / length) }}
        onPointerDown={(e) => haul(e, cue.at, others, (by) => reshape('whole', cue.at + by), show)}
        onContextMenu={() => {
          editor.pickCue(index);
          setOwn({
            label: 'This caption',
            // The rest is what every place has for a caption that is picked.
            before: cue.check
              ? [
                  offer('caption.right', 'Looks right', () => looksRight(editor, scene!, cue), {
                    icon: <Check size={16} aria-hidden="true" />,
                    enabled: editor.editable,
                  }),
                ]
              : [],
          });
        }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (by && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            const to = onFrame(cue.at + by / clip.fps, clip.fps);
            timeCue(editor, scene!, cue, 'whole', to);
          } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            e.stopPropagation();
            removeCue(editor, scene!, cue);
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            show();
          }
        }}
      >
        <span className="mc-piece-name">{cue.text || 'Empty'}</span>
        <span className="mc-edge" data-side="start" onPointerDown={(e) => grab(e, 'start')} />
        <span className="mc-edge" data-side="end" onPointerDown={(e) => grab(e, 'end')} />
      </button>
    );
  };

  const cameraKeys = Object.values((timeline?.camera ?? {}) as Record<string, Key[]>);
  const cameraMoments = [...new Set(cameraKeys.flatMap((keys) => keys.map(([at]) => at)))];

  return (
    <>
      <div className="mc-line mc-ruler">
        <span className="mc-line-label">
          Scene
          <span className="mc-zoom">
            <IconButton
              label="Zoom out of the timeline"
              size="sm"
              disabled={scale <= 1}
              onClick={() => editor.zoomTimeline(1 / 1.6)}
            >
              <ZoomOut size={14} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Zoom in on the timeline"
              size="sm"
              onClick={() => editor.zoomTimeline(1.6)}
            >
              <ZoomIn size={14} aria-hidden="true" />
            </IconButton>
          </span>
        </span>
        <div
          ref={ruler}
          className="mc-line-track"
          role="slider"
          aria-label="Time in the scene"
          aria-valuemin={0}
          aria-valuemax={length}
          aria-valuenow={0}
          aria-valuetext="Use the arrow keys to go frame by frame"
          tabIndex={0}
          onPointerDown={(e) => scrub(e, length, editor.seek)}
          onKeyDown={(e) => {
            if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              return editor.seek(e.key === 'Home' ? 0 : length);
            }
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!by || e.altKey) return;
            e.preventDefault();
            editor.byFrames(by * (e.shiftKey ? clip.fps : 1));
          }}
        >
          {ticks.map((at) => (
            <span key={at} className="mc-tick" style={{ left: percent(at / length) }}>
              {at / length < 0.97 && (length > 60 ? clock(at, 0) : `${at} s`)}
            </span>
          ))}
        </div>
      </div>
      <CommentLane length={length} />
      <ContextMenu
        label={own?.label ?? 'These elements'}
        groups={own?.groups ?? [...(own?.before?.length ? [own.before] : []), ...groups]}
        onOpen={({ target, byKeys }) => {
          // The camera's diamonds have no menu of their own.
          if (target.closest('button.mc-cue')) return;
          if (!target.closest('button.mc-key')) setOwn(null);
          const id = target.closest<HTMLElement>('[data-row]')?.dataset.row;
          if (!id) {
            if (!byKeys) editor.select([]);
            return;
          }
          const piece = target.closest<HTMLElement>('[data-piece]')?.dataset.piece;
          if (piece !== undefined && !(picked.length > 1 && picked.includes(id)))
            editor.select([id], Number(piece));
          else if (!picked.includes(id)) editor.select([id]);
        }}
      >
        <div className="mc-rows" id="mc-timeline-rows">
          {rows.length || cues.length ? (
            <div ref={body} role="grid" aria-multiselectable aria-label="Elements">
              {cues.length > 0 && (
                <div role="row" className="mc-line mc-captions-line">
                  <span role="rowheader" className="mc-line-label">
                    Captions
                  </span>
                  <div role="gridcell" className="mc-line-track">
                    {cues.map(caption)}
                  </div>
                </div>
              )}
              {rows.map((row, index) => {
                const on = picked.includes(row.id);
                return (
                  <div
                    key={row.id}
                    role="rowgroup"
                    className="mc-row"
                    data-row={row.id}
                    data-on={on || undefined}
                  >
                    <div role="row" className="mc-line">
                      <span
                        className="mc-line-label"
                        role="rowheader"
                        aria-selected={on}
                        tabIndex={on || (!picked.length && index === 0) ? 0 : -1}
                        data-loose={!row.element?.pinned || undefined}
                        style={{ '--depth': Math.min(row.depth, 4) } as React.CSSProperties}
                        onPointerDown={(e) => e.button === 0 && pick(e, row.id)}
                        onDoubleClick={() => editor.startTyping(row.id)}
                        onKeyDown={(e) => along(e, index, row.id)}
                      >
                        {row.name}
                      </span>
                      <div role="gridcell" className="mc-line-track">
                        {bar(row)}
                        <Ghosts element={row.id} length={length} />
                      </div>
                    </div>
                    {on &&
                      picked.length === 1 &&
                      properties(row.track).map((name) => (
                        <div key={name} role="row" className="mc-line mc-sub">
                          <span role="rowheader" className="mc-line-label">
                            {propertyOf(name).label}
                          </span>
                          <div role="gridcell" className="mc-line-track">
                            {keysOf(row.track, name).map(([at], index) =>
                              diamond(row, at, [name], propertyOf(name).label, index),
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                );
              })}
              {cameraMoments.length > 0 && (
                <div role="row" className="mc-line mc-camera">
                  <span role="rowheader" className="mc-line-label">
                    Camera
                  </span>
                  <div role="gridcell" className="mc-line-track">
                    {cameraMoments.map((at) => (
                      <span key={at} className="mc-key" style={{ left: percent(at / length) }} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="mc-hint">
              The parts of the scene show here, with when each one arrives and leaves.
            </p>
          )}
        </div>
      </ContextMenu>
      {scale > 1 && <Pan scale={scale} from={from} onPan={editor.panTimeline} />}
      <div className="mc-over" aria-hidden="true">
        <div className="mc-line-track">
          {guide !== null && (
            <span className="mc-guide" style={{ left: percent(guide / length) }} />
          )}
          <span ref={head} className="mc-head" />
        </div>
      </div>
    </>
  );
}

/** Every moment of a track that something else can be lined up with. */
function times(track: Track): number[] {
  const out: number[] = [];
  for (const move of [track.enter, track.exit]) if (move) out.push(move.at, move.at + move.dur);
  for (const piece of piecesOf(track)) out.push(piece.at, endOf(piece));
  for (const name of properties(track)) out.push(...keysOf(track, name).map(([at]) => at));
  return out;
}

/** The lowest that it can be made, and what is left for the preview above it. */
const LOWEST = 120;
const ABOVE = 260;

/** The upper edge of the timeline, which makes it higher or lower. */
function Edge({
  bar,
  height,
  onHeight,
}: {
  bar: RefObject<HTMLElement | null>;
  height: number | null;
  onHeight: (height: number | null) => void;
}) {
  const [now, setNow] = useState(0);
  const most = Math.max(LOWEST, innerHeight - ABOVE);
  const to = (height: number) => onHeight(Math.round(Math.min(most, Math.max(LOWEST, height))));
  useEffect(() => {
    const watch = new ResizeObserver(() => setNow(Math.round(bar.current!.offsetHeight)));
    watch.observe(bar.current!);
    return () => watch.disconnect();
  }, [bar]);
  return (
    <Tooltip content="Drag to make the timeline higher or lower" side="top">
      <div
        className="mc-timeline-edge"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Height of the timeline"
        aria-valuemin={LOWEST}
        aria-valuemax={most}
        aria-valuenow={now}
        tabIndex={0}
        onDoubleClick={() => onHeight(null)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const was = bar.current!.offsetHeight;
          drag(e, {
            move: (_dx, dy) => to(was - dy),
            drop: () => {},
            cancel: () => onHeight(height),
          });
        }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? 24 : e.key === 'ArrowDown' ? -24 : 0;
          if (e.key === 'Home') to(LOWEST);
          else if (e.key === 'End') to(most);
          else if (by) to(now + by);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
    </Tooltip>
  );
}

export function Timeline({
  groups,
  ...menus
}: { groups: MenuEntry[][]; forScene: MenuEntry[][] } & SoundMenus) {
  const [editor, { clip }] = useEditor();
  const bar = useRef<HTMLElement>(null);
  const [height, setHeight] = useKeptNumber('motion-canvas.timeline');
  const detail = useRef<HTMLDivElement>(null);
  const { scale, from } = editor.zoomed();
  useEffect(() => {
    // The page itself would zoom or scroll otherwise, which only a listener of its own can keep.
    const turn = (e: WheelEvent) => {
      const track = detail.current!.querySelector('.mc-ruler .mc-line-track')!;
      const { x, width } = track.getBoundingClientRect();
      const { scale, from } = editor.zoomed();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const at = Math.min(1, Math.max(0, (e.clientX - x) / width));
        editor.zoomTimeline(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 150), at);
        return;
      }
      const across = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (scale <= 1 || Math.abs(across) <= (e.shiftKey ? 0 : Math.abs(e.deltaY))) return;
      e.preventDefault();
      editor.panTimeline(from + across / width);
    };
    const element = detail.current!;
    // Two fingers: what was between them stays there.
    let apart = 0;
    const fingers = ({ touches: [one, other] }: TouchEvent) => ({
      apart: Math.max(20, Math.abs(one!.clientX - other!.clientX)),
      middle: (one!.clientX + other!.clientX) / 2,
    });
    const pinch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (apart = 0);
      e.preventDefault();
      const now = fingers(e);
      if (apart) {
        const { x, width } = detail
          .current!.querySelector('.mc-ruler .mc-line-track')!
          .getBoundingClientRect();
        editor.zoomTimeline(now.apart / apart, Math.min(1, Math.max(0, (now.middle - x) / width)));
      }
      ({ apart } = now);
    };
    const lifted = () => void (apart = 0);
    // The second finger picks and drags nothing.
    const second = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'touch' && !e.isPrimary) e.stopPropagation();
    };
    element.addEventListener('wheel', turn, { passive: false });
    element.addEventListener('touchstart', pinch, { passive: false });
    element.addEventListener('touchmove', pinch, { passive: false });
    element.addEventListener('touchend', lifted);
    element.addEventListener('touchcancel', lifted);
    element.addEventListener('pointerdown', second, true);
    return () => {
      element.removeEventListener('wheel', turn);
      element.removeEventListener('touchstart', pinch);
      element.removeEventListener('touchmove', pinch);
      element.removeEventListener('touchend', lifted);
      element.removeEventListener('touchcancel', lifted);
      element.removeEventListener('pointerdown', second, true);
    };
  }, [editor]);
  return (
    <section
      ref={bar}
      className="mc-timeline"
      aria-label="Timeline"
      data-region
      tabIndex={-1}
      style={
        {
          '--mc-sounds': rowsOfSounds(clip),
          '--mc-most': mostRows(clip),
          ...(height ? { height: `min(${height}px, 100vh - ${ABOVE}px)` } : {}),
        } as CSSProperties
      }
    >
      <Edge bar={bar} height={height} onHeight={setHeight} />
      <Whole {...menus} />
      <div
        ref={detail}
        className="mc-detail"
        data-zoomed={scale > 1 || undefined}
        style={{ '--mc-scale': scale, '--mc-from': from } as CSSProperties}
      >
        <Detail groups={groups} />
      </div>
    </section>
  );
}
