import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton, PropertyRow, Select, Switch } from '@canvas/design';
import { SHAPES } from './clip';
import { NumberField } from './Fields';
import { languageName } from './captions';
import { useEditor } from './hooks';
import { Download, X } from './icons';
import type { Editor } from './editor';
import { NONE, backgroundOf } from './looks';
import { FindingList, sentence } from './RowsView';
import { DRAWN, type Finding } from './rows';
import { plain } from './numbers';
import * as studio from './studio';
import { clock, inSeconds, lengthOf, spans } from './timing';

export interface Export {
  /** What is being made, in words. */
  what: string;
  id: number;
  /** What the clip was like when it began (`editor.digest`). */
  of: string;
  /** The diagrams that were in it, each with a hash of its file. */
  drawings: Record<string, string>;
  at: studio.Exporting;
}

/** An export that takes at most this many seconds starts at once. */
const QUICK = 60;

/** The engine does not know it any more. */
const LOST =
  'The canvas was started again while the export was going on. See whether it is in the clip’s build folder, or export again.';

/** Where a tab keeps the export it began, which goes on while the page is away. */
const kept = (path: string) => `motion-export:${path}`;

function goingOn(path: string): Export | null {
  try {
    const was = JSON.parse(sessionStorage.getItem(kept(path)) ?? 'null') as Omit<Export, 'at'>;
    return was && { ...was, at: { done: 0, total: 0 } };
  } catch {
    return null;
  }
}

/** The one export of this page, which goes on while the dialog is closed or the page is left. */
export function useExport(editor: Editor) {
  const { path } = editor;
  const [now, setNow] = useState<Export | null>(() => goingOn(path));
  const [problem, setProblem] = useState<string | null>(null);
  /** The clip is looked over, to know whether it can be made at once. */
  const [looking, setLooking] = useState(false);
  /** Ends the look at the clip before a quick export. */
  const giveUp = useRef(() => {});
  const busy = now !== null && !now.at.film && !now.at.problem;
  const id = now?.id;
  useEffect(() => {
    if (!busy || id === undefined) return;
    let over = false;
    const ask = () =>
      studio.exporting(id).then(
        (at) => {
          if (over) return;
          setNow((was) => was && { ...was, at });
        },
        (error: Error) => {
          // A connection that is gone for a moment says nothing of the export, which goes on.
          if (over || error instanceof studio.Away) return;
          setProblem(LOST);
          setNow(null);
        },
      );
    const timer = setInterval(() => void ask(), 400);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [busy, id]);
  useEffect(() => {
    if (busy && now) {
      const { at: _, ...rest } = now;
      sessionStorage.setItem(kept(path), JSON.stringify(rest));
    } else sessionStorage.removeItem(kept(path));
  }, [path, busy, now]);
  const start = useCallback(
    async (what: string, order: studio.Order) => {
      setProblem(null);
      setNow(null);
      try {
        const of = editor.digest();
        const { drawings } = editor.live;
        const { id } = await studio.startExport(path, order);
        setNow({ what, id, of, drawings, at: { done: 0, total: 0 } });
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
      }
    },
    [editor, path],
  );
  const stop = () => {
    if (now && busy) void studio.stopExport(now.id).catch(() => {});
    setNow(null);
  };
  /** Go back to what can be chosen, unless something is being made. */
  const again = () => {
    if (busy) return;
    setNow(null);
    setProblem(null);
  };
  /** Make it at once, unless that takes long or something is worth a look first. */
  const quick = async (order: studio.Order) => {
    if (busy || looking) return;
    setNow(null);
    setProblem(null);
    setLooking(true);
    const over = new AbortController();
    try {
      const clean = async (drawn: boolean) => {
        const { problems, findings } = await studio.check(path, order, drawn, over.signal);
        return !problems.length && !findings.length;
      };
      const ready = async () => {
        // One that takes long is set up in the dialog, where the check goes on.
        const cost = await studio.cost(path, order, over.signal);
        if (!('takes' in cost) || cost.takes > QUICK) return false;
        // Drawing the scenes takes a while, and is not waited for once there is something to look at.
        return (await clean(false)) && (await clean(true));
      };
      const given = new Promise<false>(
        (done) =>
          (giveUp.current = () => {
            done(false);
            // The dialog asks the engine itself, which looks at one thing at a time.
            over.abort();
          }),
      );
      if (await Promise.race([ready(), given])) await start('The whole clip', order);
    } catch {
      // The dialog asks the same, and says what is wrong.
    } finally {
      setLooking(false);
    }
  };
  /** Whether what was made is not what the clip is now. */
  const outdated = () => {
    if (!now) return false;
    // Only those that were placed since the page was loaded are known.
    const redrawn = Object.entries(editor.live.drawings).some(
      ([file, hash]) => (now.drawings[file] ?? hash) !== hash,
    );
    return redrawn || now.of !== editor.digest();
  };
  return {
    now,
    busy,
    outdated,
    looking,
    choose: () => giveUp.current(),
    quick,
    problem: problem ?? now?.at.problem ?? null,
    start,
    stop,
    again,
  };
}

/** What to say of an export that ended while its dialog was closed. */
export const endedAs = ({ at }: Export) =>
  at.film ? `${FORMATS[at.film.format].ready} ready.` : `It was not exported. ${at.problem ?? ''}`;

const megabytes = (bytes: number) =>
  bytes < 1e6
    ? `${Math.max(1, Math.round(bytes / 1e3))}\u00a0KB`
    : `${(bytes / 1e6).toFixed(1)}\u00a0MB`;

const portion = ({ done, total }: studio.Exporting) => (total ? Math.min(1, done / total) : 0);

export const progress = (at: studio.Exporting) => `${Math.floor(portion(at) * 100)}%`;

/** What is offered for each format, and what the file is called once it is there. */
const FORMATS: Record<
  studio.Format,
  { name: string; ready: string; sound?: boolean; clear?: boolean; folder?: boolean }
> = {
  mp4: { name: 'MP4, for mail, chat and slides', ready: 'The video is', sound: true },
  gif: { name: 'GIF, for documents and tickets', ready: 'The GIF is' },
  webm: { name: 'WebM, for web pages', ready: 'The video is', sound: true, clear: true },
  mov: { name: 'MOV, for a video editor', ready: 'The video is', sound: true, clear: true },
  frames: { name: 'A picture of each frame', ready: 'The pictures are', clear: true, folder: true },
  html: { name: 'Web page in one file, to send or edit', ready: 'The page is', sound: true },
  lottie: { name: 'Lottie, for an app or a web page', ready: 'The Lottie file is', clear: true },
  otio: {
    name: 'Edit list, to finish in a video editor',
    ready: 'The edit list is',
    sound: true,
    clear: true,
    folder: true,
  },
  png: { name: 'A picture of this moment', ready: 'The picture is', clear: true },
};

const count = (n: number) => n.toLocaleString('en-US');

/** "about 20 seconds", as exact as a guess can be. */
export function roughly(seconds: number): string {
  if (seconds < 5) return 'a few seconds';
  if (seconds < 55) return `about ${Math.round(seconds / 5) * 5} seconds`;
  if (seconds < 90) return 'about a minute';
  if (seconds < 55 * 60) return `about ${Math.round(seconds / 60)} minutes`;
  if (seconds < 90 * 60) return 'about an hour';
  return `about ${Math.round(seconds / 3600)} hours`;
}

/** The most that comes as one zip file (`MOST` in `pictures.rs`), with some room. */
const LARGEST_ZIP = 4.2e9;

/** Longer than this, and the page says how to make it quicker. */
const LONG = 120;

/**
 * What the export that is set up comes to. Undefined while the engine works it out, or when it does not
 * answer. It is asked again when `clip` or `code` changes, and when the canvas is back.
 */
function useCost(
  path: string,
  order: studio.Order | null,
  clip: unknown,
  code: unknown,
  connected: boolean,
) {
  const wanted = order && JSON.stringify(order);
  const [known, setKnown] = useState<{
    of: string;
    clip: unknown;
    cost: studio.Cost | { problem: string } | { away: true };
  }>();
  useEffect(() => {
    if (!wanted) return;
    // A browser has only a few requests at once, so one that nobody waits for is given up.
    const over = new AbortController();
    // Several choices in a row are worked out once.
    const timer = setTimeout(() => {
      studio.cost(path, JSON.parse(wanted) as studio.Order, over.signal).then(
        (cost) => !over.signal.aborted && setKnown({ of: wanted, clip, cost }),
        (error: unknown) => {
          if (over.signal.aborted) return;
          const no = error instanceof studio.Refused && !(error instanceof studio.Away);
          setKnown({ of: wanted, clip, cost: no ? { problem: error.message } : { away: true } });
        },
      );
    }, 200);
    return () => {
      over.abort();
      clearTimeout(timer);
    };
  }, [path, wanted, clip, code, connected]);
  if (known?.of !== wanted) return undefined;
  // What was wrong with the clip may be mended by now.
  return 'problem' in known.cost && known.clip !== clip ? undefined : known.cost;
}

/** What the check says of the part that is set up. It is asked again when `clip` or `code` changes. */
function useCheck(path: string, order: studio.Order | null, clip: unknown, code: unknown) {
  const wanted = order && JSON.stringify(order);
  const [known, setKnown] = useState<{ of: string; found: Finding[] }>();
  useEffect(() => {
    if (!wanted) return;
    const over = new AbortController();
    const timer = setTimeout(() => {
      const look = async (drawn: boolean) => {
        const { problems, findings } = await studio.check(
          path,
          JSON.parse(wanted) as studio.Order,
          drawn,
          over.signal,
        );
        if (over.signal.aborted) return;
        const told = problems.map((message) => ({ kind: 'problem' as const, message }));
        setKnown((had) => {
          // Until the scenes are drawn again, what that said the last time stays.
          const kept =
            !drawn && had?.of === wanted ? had.found.filter((f) => DRAWN.has(f.kind)) : [];
          return { of: wanted, found: [...told, ...findings, ...kept] };
        });
        if (!drawn) await look(true);
      };
      look(false).catch(() => {});
    }, 200);
    return () => {
      over.abort();
      clearTimeout(timer);
    };
  }, [path, wanted, clip, code]);
  return known && known.of === wanted ? known.found : [];
}

export function ExportDialog({
  open,
  onOpenChange,
  job,
  publishing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  job: ReturnType<typeof useExport>;
  /** A clip is drawn one after the other: for publishing first, then for this. */
  publishing: boolean;
}) {
  const [editor, state] = useEditor();
  const { clip, scene } = state;
  const here = clip.scenes.find((s) => s.id === scene);
  const [format, setFormat] = useState<studio.Format>('mp4');
  const [what, setWhat] = useState('clip');
  const [part, setPart] = useState<[number, number] | null>(null);
  // A GIF is so much larger than a video that it starts out smaller.
  const [heights, setHeights] = useState({ gif: '540', other: '1080' });
  const [rates, setRates] = useState<{ gif: string; other: string | null }>({
    gif: '20',
    other: null,
  });
  const [shape, setShape] = useState<string | null>(null);
  const [fill, setFill] = useState(false);
  const [clear, setClear] = useState(false);
  const [asked, setAsked] = useState('picture');
  const { language } = state;
  const written = clip.captions[language] ?? [];
  const [sound, setSound] = useState(true);
  const content = useRef<HTMLDivElement>(null);
  const { now, busy, problem } = job;
  const film = now?.at.film;
  const has = FORMATS[format];
  const kind = format === 'gif' ? 'gif' : 'other';
  const length = lengthOf(clip.scenes);
  const moment = format === 'png';
  // It is drawn where it is opened, at any size.
  const drawn = format === 'html' || format === 'lottie';
  // A web page does not draw them, and has them in a file beside it.
  const ways = [
    ...(format === 'html' ? [] : [['picture', `In the picture, ${languageName(language)}`]]),
    ['srt', 'In an SRT file beside it'],
    ['vtt', 'In a VTT file beside it'],
    ['none', 'None'],
  ] as [string, string][];
  const captions =
    written.length > 0 && !moment ? (ways.some(([way]) => way === asked) ? asked : 'srt') : 'none';
  const unchecked = written.filter((cue) => cue.check).length;
  const one = what === 'scene' && here;
  const some = what === 'part';
  const [from, to] = part ?? [0, length];
  // What is behind these scenes stays, also in a file that is clear.
  const solid = clip.scenes
    .filter(({ id, hidden }) => (one || moment ? id === scene : !hidden))
    .filter(({ id }) => {
      const span = spans(clip.scenes).find((s) => s.scene.id === id);
      return !some || (span && span.start < to && span.end > from);
    })
    .filter(({ id }) => {
      const back = backgroundOf(editor, { scene: id, clip });
      return back && plain(back, 'fill') !== NONE.value;
    })
    .map(({ name }) => name);
  const height = heights[kind];
  const fps = rates[kind] ?? String(clip.fps);
  // The size is said by the shorter side, as on a television.
  const own = SHAPES.find(([, w, h]) => w * clip.height === h * clip.width);
  const other = SHAPES.find((it) => it[0] === shape && it !== own);
  const [wide, high] = other ? [other[1], other[2]] : [clip.width, clip.height];
  const across = (short: number) => {
    const by = short / Math.min(wide, high);
    const even = (side: number) => Math.round((side * by) / 2) * 2;
    return `${even(wide)} × ${even(high)}`;
  };
  const order: studio.Order = {
    format,
    ...((one || moment) && here ? { scene: here.id } : {}),
    ...(moment ? { at: editor.time } : some ? { from, to } : {}),
    ...(other ? { shape: other[0], ...(fill ? { fill } : {}) } : {}),
    ...(drawn ? {} : { height: Number(height) }),
    ...(moment || format === 'html' ? {} : { fps: Number(fps) }),
    ...(clear && has.clear ? { clear } : {}),
    ...(captions === 'none'
      ? {}
      : { captions: captions as NonNullable<studio.Order['captions']>, language }),
    ...(sound || !has.sound ? {} : { silent: true }),
  };
  const setting = open && !film && !busy && clip.scenes.length > 0;
  const cost = useCost(editor.path, setting ? order : null, clip, state.compiled, editor.connected);
  // The size and the rate make no difference to it.
  const { scene: of, at, from: start, to: until, silent } = order;
  const found = useCheck(
    editor.path,
    setting
      ? {
          format,
          scene: of,
          at,
          from: start,
          to: until,
          shape: order.shape,
          fill: order.fill,
          captions: order.captions,
          language: order.language,
          silent,
        }
      : null,
    clip,
    state.compiled,
  );
  const cannot = cost && 'problem' in cost ? cost.problem : null;
  const takes = cost && 'takes' in cost ? cost.takes : null;
  const begin = () =>
    void job.start(
      moment || one
        ? (here?.name ?? '')
        : some
          ? `From ${clock(from)} to ${clock(to)}`
          : 'The whole clip',
      order,
    );
  const choosePart = () => {
    const span = spans(clip.scenes).find((it) => it.scene.id === scene);
    setPart(part ?? (span ? [span.start, span.end] : [0, length]));
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          ref={content}
          className="dc-dialog mc-export"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current?.focus();
          }}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Export</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          {film ? (
            <div className="mc-export-body" role="status">
              <p>
                <strong>{FORMATS[film.format].ready} ready.</strong> {now.what},{' '}
                {film.format !== 'png' && `${clock(film.seconds)}, `}
                {film.format === 'frames' && `${count(film.frames)} pictures, `}
                {film.format !== 'html' &&
                  film.format !== 'lottie' &&
                  `${film.width} × ${film.height}, `}
                {megabytes(film.bytes)}.
              </p>
              {job.outdated() && (
                <p className="mc-export-old">
                  The clip was changed since this was made. Export again to have the changes in it.
                </p>
              )}
              <p className="mc-hint">
                {film.format === 'frames' ? 'They are' : 'It is'} in your project at{' '}
                <code>{film.file}</code>.
                {film.captions && (
                  <>
                    {' '}
                    The captions are beside it, at <code>{film.captions}</code>.
                  </>
                )}
              </p>
              {film.format === 'otio' && (
                <p className="mc-hint">
                  Open the .otio file in there with your video editor. It puts the film of each
                  scene and the sound on its timeline.
                </p>
              )}
              {film.format === 'lottie' && (
                <p className="mc-hint">
                  It has no sound, and its words are shapes, so they look the same everywhere.
                </p>
              )}
              {film.format === 'html' && (
                <p className="mc-hint">
                  It plays in any browser, without a network. People can change its words, its
                  single numbers and timing there, and save a copy. The rows of a chart are changed
                  here.
                </p>
              )}
              {film.notes.map((note) => (
                <p key={note} className="mc-hint">
                  {sentence({ message: note }, clip)}
                </p>
              ))}
              <div className="mc-export-actions">
                <Button onClick={job.stop}>Export another</Button>
                {FORMATS[film.format].folder && film.bytes > LARGEST_ZIP ? (
                  <span className="mc-hint">It is too large to download from here.</span>
                ) : (
                  <a
                    className="dc-button dc-button-primary dc-button-md"
                    href={studio.filmUrl(now.id)}
                    download={
                      film.file.split('/').at(-1)! + (FORMATS[film.format].folder ? '.zip' : '')
                    }
                  >
                    <Download size={16} aria-hidden="true" />
                    Download
                  </a>
                )}
              </div>
            </div>
          ) : busy ? (
            <div className="mc-export-body">
              <p role="status">Drawing the frames. You can close this and go on working.</p>
              <div
                className="mc-progress"
                role="progressbar"
                aria-label="Export"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.floor(portion(now!.at) * 100)}
              >
                <span style={{ width: progress(now!.at) }} />
              </div>
              <div className="mc-export-actions">
                <span className="mc-hint">
                  {!now!.at.total
                    ? publishing
                      ? 'It begins once the clip is published'
                      : 'Getting the scenes ready'
                    : now!.at.done < now!.at.total
                      ? `${count(now!.at.done)} of ${count(now!.at.total)} frames`
                      : 'Finishing the file'}
                </span>
                <Button onClick={job.stop}>Stop</Button>
              </div>
            </div>
          ) : job.looking ? (
            <div className="mc-export-body">
              <p role="status">Looking the clip over.</p>
              <div className="mc-export-actions">
                <span className="mc-hint">It is exported then, if nothing needs a look.</span>
                <Button onClick={job.choose}>Choose a format and size</Button>
              </div>
            </div>
          ) : (
            <div className="mc-export-body">
              <PropertyRow label="Format">
                <Select
                  label="Format"
                  value={format}
                  options={Object.entries(FORMATS)
                    .filter(([id]) => id !== 'png' || here)
                    .map(([id, { name }]) => [id, name])}
                  onChange={(to) => setFormat(to as studio.Format)}
                />
              </PropertyRow>
              {written.length > 0 && !moment && (
                <PropertyRow label="Captions">
                  <Select label="Captions" value={captions} options={ways} onChange={setAsked} />
                </PropertyRow>
              )}
              {captions !== 'none' && unchecked > 0 && (
                <p className="mc-hint">
                  {unchecked === 1 ? 'One caption' : `${unchecked} captions`} still{' '}
                  {unchecked === 1 ? 'waits' : 'wait'} for someone to check{' '}
                  {unchecked === 1 ? 'it' : 'them'}.
                </p>
              )}
              {has.sound && state.mix.key !== null && (
                <PropertyRow label="Sound">
                  <Switch label="Sound in the video" checked={sound} onChange={setSound} />
                </PropertyRow>
              )}
              <PropertyRow label="What">
                {moment ? (
                  <span>
                    {here?.name}, at {clock(editor.time)}
                  </span>
                ) : (
                  <Select
                    label="What to export"
                    value={one || some ? what : 'clip'}
                    options={[
                      ['clip', 'The whole clip'],
                      ...(here ? [['scene', `Only “${here.name}”`] as [string, string]] : []),
                      ['part', 'A part of the clip'],
                    ]}
                    onChange={(to) => {
                      if (to === 'part') choosePart();
                      setWhat(to);
                    }}
                  />
                )}
              </PropertyRow>
              {some && !moment && (
                <PropertyRow label="From, to">
                  <span className="mc-export-part">
                    <NumberField
                      label="From"
                      unit="s"
                      step={0.1}
                      min={0}
                      max={length}
                      value={from}
                      // Past the end the end goes along, since people type the start first.
                      onChange={(at) =>
                        setPart([at, at < to ? to : Math.min(length, at + to - from)])
                      }
                    />
                    <NumberField
                      label="To"
                      unit="s"
                      step={0.1}
                      min={0}
                      max={length}
                      value={to}
                      onChange={(at) =>
                        setPart([at > from ? from : Math.max(0, at - to + from), at])
                      }
                    />
                  </span>
                </PropertyRow>
              )}
              <PropertyRow label="Shape">
                <Select
                  label="Shape"
                  value={other?.[0] ?? 'own'}
                  options={[
                    ['own', own ? `As the clip, ${own[0]}` : 'As the clip'],
                    ...SHAPES.filter((it) => it !== own).map(
                      ([name, , , about]) => [name, `${about}, ${name}`] as [string, string],
                    ),
                  ]}
                  onChange={(to) => setShape(to === 'own' ? null : to)}
                />
              </PropertyRow>
              {other && (
                <>
                  <PropertyRow label="Picture">
                    <Select
                      label="Picture"
                      value={fill ? 'fill' : 'whole'}
                      options={[
                        ['whole', 'All of it, with the background around it'],
                        ['fill', 'Fills the frame, and loses its edges'],
                      ]}
                      onChange={(to) => setFill(to === 'fill')}
                    />
                  </PropertyRow>
                  <p className="mc-hint">
                    The scenes stay laid out as they are. Ask the AI to lay the clip out for{' '}
                    {other[0]} if it should use the whole frame.
                  </p>
                </>
              )}
              {!drawn && (
                <PropertyRow label="Size">
                  <Select
                    label="Size"
                    value={height}
                    options={
                      kind === 'gif'
                        ? [
                            ['360', `Small, ${across(360)}`],
                            ['540', `Medium, ${across(540)}`],
                            ['720', `Large, ${across(720)}`],
                          ]
                        : [
                            ['720', `Small, ${across(720)}`],
                            ['1080', `Full HD, ${across(1080)}`],
                            ['2160', `4K, ${across(2160)}`],
                          ]
                    }
                    onChange={(to) => setHeights({ ...heights, [kind]: to })}
                  />
                </PropertyRow>
              )}
              {!moment && format !== 'html' && (
                <PropertyRow label="Motion">
                  <Select
                    label="Frames in a second"
                    value={fps}
                    options={
                      kind === 'gif'
                        ? [
                            ['10', 'Smaller file, 10 frames a second'],
                            ['20', 'Normal, 20 frames a second'],
                            ['25', 'Smooth, 25 frames a second'],
                          ]
                        : [
                            ...([30, 60].includes(clip.fps)
                              ? []
                              : [
                                  [
                                    String(clip.fps),
                                    `As the clip, ${clip.fps} frames a second`,
                                  ] as [string, string],
                                ]),
                            ['30', 'Normal, 30 frames a second'],
                            ['60', 'Smooth, 60 frames a second'],
                          ]
                    }
                    onChange={(to) => setRates({ ...rates, [kind]: to })}
                  />
                </PropertyRow>
              )}
              {has.clear && (
                <PropertyRow label="Behind it">
                  <Select
                    label="Background"
                    value={clear ? 'clear' : 'kept'}
                    options={[
                      ['kept', 'The background of the clip'],
                      ['clear', 'Clear, to lay over something else'],
                    ]}
                    onChange={(to) => setClear(to === 'clear')}
                  />
                </PropertyRow>
              )}
              {clear && has.clear && solid.length > 0 && (
                <p className="mc-hint" role="note">
                  {solid.map((name) => `“${name}”`).join(', ')}{' '}
                  {solid.length === 1
                    ? 'has a background, so nothing shows through it.'
                    : 'have a background, so nothing shows through them.'}{' '}
                  To take it away, choose None under Background, on the right side of the scene.
                </p>
              )}
              {found.length > 0 && !cannot && (
                <section className="mc-export-check" aria-label="Worth a look first">
                  <h3>Worth a look first</h3>
                  <FindingList found={found} onGo={() => onOpenChange(false)} />
                </section>
              )}
              {(problem ?? cannot) && (
                <p className="mc-export-problem" role="alert">
                  {problem ?? cannot}
                </p>
              )}
              {takes !== null && takes > LONG && (
                <p className="mc-hint">
                  This is a long export. A smaller size{fps === '60' && ', or 30 frames a second,'}{' '}
                  is quicker. You can go on working while it is made.
                </p>
              )}
              <div className="mc-export-actions">
                <span className="mc-hint" role="status">
                  {cannot || !clip.scenes.length ? (
                    ''
                  ) : cost && 'away' in cost ? (
                    'The canvas has stopped, so nothing can be exported until it is back.'
                  ) : cost && 'takes' in cost ? (
                    <>
                      {!moment &&
                        `${inSeconds(cost.seconds)}${format === 'html' ? '' : `, ${count(cost.frames)} frames`}. `}
                      Takes {roughly(cost.takes)}.
                    </>
                  ) : (
                    'Working out how long it takes'
                  )}
                </span>
                <Button
                  variant="primary"
                  onClick={begin}
                  disabled={!clip.scenes.length || cannot !== null || (!!cost && 'away' in cost)}
                >
                  Export
                </Button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
