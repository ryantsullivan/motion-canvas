// The state of the page of one clip: the live clip, where the playhead is, what is picked, and what is
// being dragged. Components read `getState` and call the methods; nothing else changes the clip.
import { typesIn, type ConnectionState } from '@canvas/design';
import { holderOf } from './adding';
import { isBackground } from './names';
import { says } from './numbers';
import type * as Y from 'yjs';
import {
  EMPTY,
  addScene,
  keysOf,
  freshSceneId,
  isDrawn,
  mergeScenes,
  read,
  removeScene,
  setCaptions,
  setClip,
  setCode,
  setNarration,
  setOrder,
  setRows,
  setScene,
  setTrack,
  timelineOf,
  type Clip,
  type Key,
  type Scene,
  type Track,
} from './clip';
import { beginsOf, partAt, takingOf, type How } from './begins';
import { cuesOf, swapped, type Caption } from './captions';
import { piecesOf } from './films';
import { ms } from './json';
import { connect, type AtWork, type Link } from './link';
import { Previews, type Copy } from './previews';
import { numberOf, type Point, type Rect } from './placing';
import { flat, widthOf, withLines, wordsEdits } from './lines';
import type { Box, Drawn, FromFrame, Lines, ToFrame } from './protocol';
import { Review } from './review/review';
import {
  columnEdits,
  drawingsIn,
  DRAWN,
  findings,
  usedBy,
  onto,
  readRows,
  renamed,
  type Finding,
  type RowChange,
  type RowsRead,
} from './rows';
import { SILENT, setCue, voicedIn, type Cue, type Mix, type Recording } from './sounds';
import { Speaker } from './speaker';
import { Speech, type Speaking } from './speech';
import * as studio from './studio';
import {
  pointsOf,
  landed,
  lengthOf,
  moving,
  onFrame,
  shiftedAll,
  spanAt,
  spans,
  type Span,
} from './timing';
import { otherLetters } from './letters';
import { isPending } from './pending';
import { resend, type Unsent } from './unsent';
import { Nudges } from './arranging';

/** What a drag would change, before it is let go. */
export interface Draft {
  /** The length that a scene is dragged to. */
  length?: { scene: string; seconds: number };
  /** By scene, then by element. */
  tracks?: Record<string, Record<string, Track | null>>;
  /** A caption that is moved or trimmed, as it was and as it is now. */
  caption?: { language: string; was: Caption; now: Caption };
  /** Fields of sounds, by the sound. */
  audio?: Record<string, Partial<Cue>>;
}

/** The captions with one that is being dragged. What else changes meanwhile stays. */
const withCaption = (
  all: Clip['captions'],
  { language, was, now }: NonNullable<Draft['caption']>,
): Clip['captions'] => ({
  ...all,
  [language]: all[language] ? swapped(all[language], was, now) : null,
});

export interface Notice {
  /** Counts up, so that the same words can be said twice. */
  id: number;
  text: string;
  /** Something the person has to know, which stays until it is closed. */
  problem: boolean;
  /** Someone may be away when it is said, so it stays until it is closed. */
  stays?: boolean;
  /** What to do instead. */
  offer?: { title: string; run: () => void };
}

export interface Compiled {
  elements: studio.Element[];
  /** The code that the elements are read from. */
  source: string;
  /** Why the code cannot be drawn. The last code that could still shows. */
  problem?: string;
}

/** The ways to look at the same clip. */
export const VIEWS = ['storyboard', 'scenes', 'script'] as const;
export type View = (typeof VIEWS)[number];

export interface State {
  view: View;
  connection: ConnectionState;
  /** Whether the clip has been read. */
  opened: boolean;
  /** Why it cannot be opened. */
  missing: boolean;
  /** Why the clip cannot be opened. */
  broken: string | null;
  /** The clip with what is being dragged. */
  clip: Clip;
  /** The scene in the preview. */
  scene: string | null;
  elements: string[];
  /** Which piece of the video that is picked, by its number. */
  piece: number | null;
  /** Which caption of the scene is picked, by its number. */
  cue: number | null;
  /** The language of the captions that show. */
  language: string;
  captionsShow: boolean;
  /** The videos and pictures in the clip's folder. */
  media: studio.Item[];
  /** The videos that the preview cannot play yet. */
  copies: Record<string, Copy>;
  /** How many times a video came for the preview. */
  filmed: number;
  /** The file that is being copied into the clip. */
  bringing: string | null;
  /** The sound that is picked. Then no element is. */
  sound: string | null;
  /** What the engine made of the sounds. */
  mix: Mix;
  /** Whether the preview is heard. */
  hearing: boolean;
  playing: boolean;
  loop: boolean;
  compiled: Record<string, Compiled>;
  /** What scenes threw as they ran. */
  failed: Record<string, string>;
  /** The scenes that can be seen in the preview. */
  loaded: ReadonlySet<string>;
  boxes: { scene: string; time?: number; boxes: Box[]; unseen?: Box[]; caption: Rect | null };
  /** How what is picked is drawn, once the preview has said it. */
  drawn: Drawn[];
  claude: AtWork | null;
  /** What Claude changed last, marked for a moment. */
  marked: { scene: string; elements: string[] } | null;
  canUndo: boolean;
  canRedo: boolean;
  kit: studio.Kit | null;
  /** The element whose words are being typed. */
  typing: string | null;
  /** What the timeline shows of a scene, when that is not all of it. */
  zoom: { scene: string | null; scale: number; from: number } | null;
  /** Whether some of the words that are typed are not in the clip yet. */
  wording: boolean;
  /** Words that the person typed and the code has not yet, as while the canvas is stopped. */
  written: { scene: string; id: string; text: string } | null;
  notice: Notice | null;
  /** Another text for a scene when its picture would look different. */
  cards: Record<string, string>;
  /** What needs a look before the clip is shown. */
  findings: Finding[];
  /** What is done with the models for speech, and whether its dialog is open. */
  speech: Speaking | null;
  speechShows: boolean;
}

/** What is typed on the scene so far. */
type Typed = Pick<Extract<FromFrame, { type: 'typing' }>, 'text' | 'x' | 'y' | 'wrap'>;
/** Words that a person types, which go into the code at each pause. */
interface Wording {
  scene: string;
  id: string;
  /** Which piece of an element that has several. */
  run?: number;
  /** Its lines are ours to break. Other words are only words. */
  lined: boolean;
  /** The code that the ids are from. */
  seen: string | undefined;
  lines: string[];
  kept: string;
  /** The width it has in the code. */
  wrap: number | null;
  now: Typed | null;
  /** The same, kept until the text is left. */
  last: Typed | null;
  timer?: ReturnType<typeof setTimeout>;
  /** The last edit was refused, so the scene shows words that the clip does not have. */
  refused?: boolean;
  /** Until the frame has said where its lines break. */
  flowing?: Promise<void>;
  writing: Promise<void>;
}
/** What gives a text the width that its lines are broken at. */
const wrapEdits = (id: string, was: number | null, now: number | null): studio.Edit[] =>
  was === now ? [] : [{ op: 'setProp', id, name: 'data-wrap', value: now }];

/** What gives a turned text the place at which its first line stays where it is. */
function placeEdits({ id, lines }: Wording, { text, x, y }: Typed): studio.Edit[] {
  if (x === null || y === undefined) return [];
  const further = lines.slice(0, text.split(/[\n\v]/).length - 1);
  return [
    ...[id, ...further].map((id): studio.Edit => ({ op: 'setProp', id, name: 'x', value: x })),
    { op: 'setProp', id, name: 'y', value: y },
  ];
}

const wordingEdits = (words: Wording, now: Typed): studio.Edit[] => {
  const { id, run, lined, lines, kept, wrap } = words;
  return lined
    ? [
        ...wordsEdits(id, lines, now.text, now.x, kept),
        ...wrapEdits(id, wrap, now.wrap),
        ...placeEdits(words, now),
      ]
    : [{ op: 'setText', id, text: now.text, run }];
};

const START: State = {
  view: 'scenes',
  connection: 'connecting',
  opened: false,
  missing: false,
  broken: null,
  clip: EMPTY,
  scene: null,
  elements: [],
  piece: null,
  cue: null,
  language: 'en',
  captionsShow: true,
  media: [],
  copies: {},
  filmed: 0,
  bringing: null,
  sound: null,
  mix: SILENT,
  hearing: true,
  playing: false,
  loop: false,
  compiled: {},
  failed: {},
  loaded: new Set(),
  boxes: { scene: '', boxes: [], caption: null },
  drawn: [],
  claude: null,
  marked: null,
  canUndo: false,
  canRedo: false,
  kit: null,
  typing: null,
  zoom: null,
  wording: false,
  written: null,
  notice: null,
  cards: {},
  findings: [],
  speech: null,
  speechShows: false,
};

/** How long what Claude changed stays marked. */
const MARKED = 2600;
/** How long the person has to leave the page alone before it plays what Claude changed. */
const IDLE = 4000;
/** How long a clip can take to open before the page says that it is not there. */
const PATIENCE = 1200;

/** Where this browser remembers whether the preview is heard. It is only a convenience. */
const HEARING = 'motion-canvas.sound';
const kept = (name: string) => {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
};
const keep = (name: string, value: string) => {
  try {
    localStorage.setItem(name, value);
  } catch {
    // It still holds until the page closes.
  }
};

/** A track of something that is somewhere else by `by`. */
const shifted = (track: Track, by: Point): Track => {
  const keys = (axis: 'x' | 'y'): Key<number>[] | undefined => {
    const had = keysOf(track, axis);
    if (!by[axis]) return track[axis] as Key<number>[] | undefined;
    if (!had.length) return [[0, by[axis]]];
    return had.map(
      ([at, value, ...ease]) => [at, Number(value) + by[axis], ...ease] as Key<number>,
    );
  };
  return { ...track, x: keys('x'), y: keys('y') };
};

const hash = (text: string) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

/** How long a message about a problem shows at least, however busy the person is, in milliseconds. */
const READ = 4000;

export class Editor {
  private state = START;
  private listeners = new Set<() => void>();
  /** The clip itself, without what is being dragged or only suggested. */
  live: Clip = EMPTY;
  /** Its comments and suggestions. */
  readonly review = new Review(this);
  /** What the arrow keys move on the scene. */
  readonly nudges = new Nudges(this);
  private draft: Draft | null = null;
  private link: Link;
  private post: ((message: ToFrame) => void) | null = null;
  /** Seconds from the start of the scene in the preview. */
  private at = 0;
  /** The scene was only picked, so its best moment shows, and playing starts at its beginning. */
  resting = false;
  private timeListeners = new Set<(at: number) => void>();
  private sent = new Map<string, { code: string; timeline: unknown; seconds: number }>();
  private frame = 0;
  private touched = 0;
  /** The same by the clock, which says for Claude which of two open pages the person is at. */
  private touchedAt = Date.now();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private closed = false;
  /** Whether the page has gone on from it, also after it was closed because it cannot be opened. */
  private gone = false;
  private turn = 0;
  /** The kit that the state has, by what it depends on. */
  private kitFor = '';
  /** The one it was read for last, and the one that the pictures of the scenes are asked for with. */
  private kitHas = '';
  private cardLook = '';
  private waiting: (() => void)[] = [];
  /** The words that are being typed over, with what is in the code of them and what is not yet. */
  private words: Wording | null = null;
  /** The one before, until its words are in the code. */
  private left: Wording | null = null;
  /** The same for a field beside the scene, until its words are in the code. `open` while it has the keys. */
  private aside: (Wording & { open: boolean }) | null = null;
  /** Letters that were typed for a new text before its field was there. */
  private early: { typed: string; stop: () => void; open: boolean; over: boolean } | null = null;
  private pickedFrom: string | undefined;
  /** Changes on their way that the live clip does not have yet. */
  private underway = 0;
  /** Where to go once the words that are being typed on the scene are here. */
  private nextView: View | null = null;
  private speaker = new Speaker();
  readonly speech = new Speech(this);
  /** What the sound that is heard was mixed from. */
  private mixedFor = '';
  private loadedKey: string | null | undefined = null;
  private mixing: ReturnType<typeof setTimeout> | undefined;
  /** The engine is mixing, or the page is fetching what it mixed. */
  private isMixing = false;
  /** The person speaks into the microphone, so the clip is silent and nothing plays by itself. */
  private recording = false;
  private previews: Previews;
  /** The captions that the preview has. */
  private captioned = '';
  /** What was missing when the media were last read, so that it is asked for only once. */
  private lookedFor = new Set<string>();
  private replay: { until: number; back: number } | null = null;

  constructor(readonly path: string) {
    this.state = { ...START, hearing: kept(HEARING) !== 'false' };
    this.previews = new Previews(path, {
      copies: (copies) => this.set({ copies }),
      ready: (src, file) => {
        this.post?.({ type: 'film', src, file });
        this.tick();
        this.set({ filmed: this.state.filmed + 1 });
      },
    });
    this.link = connect(`motion:${path}`, {
      state: (connection) => {
        this.set({ connection });
        if (connection === 'connected') this.waiting.splice(0).forEach((go) => go());
      },
      opened: (doc, unsent) => this.opened(doc, unsent),
      claude: (at) => this.sawClaude(at),
    });
    this.later(PATIENCE, () => {
      if (this.state.opened) return;
      // A connection that is refused looks like one that is slow, so the list says which it is.
      studio.clips().then(
        ({ clips }) => {
          const listed = clips.find((c) => c.path === path);
          if (this.state.opened || (listed && !listed.problem)) return;
          this.set({ missing: !listed, broken: listed?.problem ?? null });
          this.close();
          if (listed) this.waitForRepair();
        },
        () => {},
      );
    });
    window.addEventListener('focus', this.onReturn);
    this.lookFor();
  }

  /** Open a clip that could not be opened as soon as its files are whole again. */
  private waitForRepair() {
    let used = false;
    const use = ({ target }: Event) => {
      if (target instanceof Element && target.closest('.mc-home-note')) return;
      used ||= target instanceof Element && !!target.closest('button, a, input, [role]');
    };
    for (const act of ['input', 'click', 'drop']) addEventListener(act, use, true);
    const look = async () => {
      const listed = await studio.clips().then(
        ({ clips }) => clips.find((c) => c.path === this.path),
        () => undefined,
      );
      // The page that says so also has a form for a new clip, which may be in use by now.
      if (listed && !listed.problem && !used) location.reload();
      else if (!this.gone) setTimeout(look, 3000);
    };
    setTimeout(look, 3000);
  }

  close() {
    this.gone = this.closed;
    this.closed = true;
    cancelAnimationFrame(this.frame);
    this.timers.forEach(clearTimeout);
    this.previews.close();
    this.speaker.close();
    this.speech.close();
    window.removeEventListener('focus', this.onReturn);
    this.link.close();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;
  set(patch: Partial<State>) {
    if (this.closed) return;
    const { elements } = this.state;
    this.state = { ...this.state, ...patch };
    if (this.state.elements !== elements) this.askDrawn();
    // While words are typed on the scene, the page is drawn once for each picture. On a slow machine letters
    // come faster than it is drawn, and those that wait behind that would be lost when the page is closed.
    if (this.words) this.drawing ||= requestAnimationFrame(this.draw);
    else this.draw();
  }
  private drawing = 0;
  private draw = () => {
    cancelAnimationFrame(this.drawing);
    this.drawing = 0;
    this.listeners.forEach((fn) => fn());
  };
  later(wait: number, go: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.closed) go();
    }, wait);
    this.timers.add(timer);
  }

  /** Tell the preview's frame something. */
  tell(message: ToFrame) {
    this.post?.(message);
  }
  private askDrawn() {
    this.post?.({ type: 'picked', ids: this.state.elements });
  }

  /** Whether the engine takes what the person does now. */
  get connected() {
    return this.state.opened && !['offline', 'connecting'].includes(this.state.connection);
  }
  /** Whether the person can change the clip now, and not only look at a suggestion. */
  get editable() {
    return this.connected && !this.review.covers;
  }
  /** The copies that are being put into the clip. */
  placing: Promise<unknown> | null = null;
  /** Something else was picked by hand since they were asked for. */
  pickedSince = false;
  /** Once the copies are there and picked. */
  async placed() {
    for (let last = null; last !== this.placing;) await (last = this.placing);
    this.placing = null;
    const { scene } = this.state;
    if (scene !== null) await this.caughtUp(scene);
  }
  /** Whether the engine has changes that it cannot write to the clip's files. */
  unkept = false;
  /** Whether something the person did is not with the engine yet, or not in the clip's files. */
  get unsaved() {
    const { wording, connection } = this.state;
    return (
      wording ||
      this.unkept ||
      isPending() ||
      this.recording ||
      this.underway > 0 ||
      this.nudges.underway ||
      this.waiting.length > 0 ||
      this.review.unsent ||
      (this.state.opened && connection !== 'connected')
    );
  }
  /** Until the clip is there and takes changes. */
  async ready() {
    while (!this.editable) await new Promise<void>((done) => this.waiting.push(done));
  }
  /** The last of the edits and steps that were asked for. */
  private lastTurn: Promise<void> = Promise.resolve();
  /** Queue an edit or a step. It begins when `before` is over, and those after it when it calls `done`. */
  private takeTurn() {
    const before = this.lastTurn;
    let done = () => {};
    const mine = new Promise<void>((over) => (done = over));
    this.lastTurn = Promise.all([before, mine]).then(() => {});
    return { before, done };
  }
  /** Until an edit is over. Beside a suggestion it waits for the clip, which is longer than others may wait. */
  private async isOver(turn: Promise<void>) {
    let over = false;
    void turn.then(() => (over = true));
    // One that is over already says so at once.
    await Promise.resolve();
    while (!over && !this.review.covers) await new Promise((done) => setTimeout(done, 20));
  }
  /** Until the engine has everything the person did. */
  async saved() {
    await this.isOver(this.lastTurn);
    while (this.state.connection !== 'connected')
      await new Promise<void>((done) => this.waiting.push(done));
  }

  /** Show the clip again, with a suggestion or without. */
  redraw = () => {
    if (this.review.covers) this.stopTyping();
    this.show();
    // What waited until the clip itself shows again goes on.
    if (this.editable && this.state.connection === 'connected')
      this.waiting.splice(0).forEach((go) => go());
  };
  /** Change what stands beside the clip, such as its comments, which undo leaves alone. */
  async write(edit: (doc: Y.Doc) => void) {
    this.touch();
    this.underway++;
    if (!this.connected) this.say('This is sent once the canvas is back.');
    while (!this.connected) await new Promise<void>((done) => this.waiting.push(done));
    this.underway--;
    const { doc } = this.link;
    doc.transact(() => edit(doc), 'person');
  }
  /** Ids of elements that last, so that something can stay on them. */
  async pin(scene: string, ids: string[]): Promise<string[]> {
    if (this.review.covers && ids.length) return this.idsInClip(scene, ids);
    const loose = ids.filter((id) => this.elementOf(id, scene)?.pinned === false);
    if (!loose.length || !this.editable) return ids;
    const seen = this.seenFor(scene, ids);
    const edited = await this.edit(
      scene,
      loose.map((id) => ({ op: 'pin', id })),
      undefined,
      seen,
    );
    if (!edited) return ids;
    this.follow(edited, scene, seen);
    return ids.map((id) => edited.ids[id] ?? id);
  }

  /** What elements of the clip with a suggestion are called in the clip as it is, without the new ones. */
  private async idsInClip(scene: string, ids: string[]): Promise<string[]> {
    const [seen, code] = [this.seenFor(scene, ids), this.live.code[scene]];
    if (code === undefined) return [];
    if (seen === code) return ids;
    try {
      const rows = usedBy(code, this.live);
      const made = await studio.compile(this.path, scene, code, rows, seen);
      if ('problem' in made) return [];
      return ids.flatMap((id) => made.ids?.[id] ?? []);
    } catch {
      // The comment still says which scene it is on, and the words of the element.
      return [];
    }
  }

  /** When the last thing was said. */
  private saidAt = 0;
  say(text: string, problem = false, offer?: Notice['offer'], stays = problem) {
    this.saidAt = performance.now();
    const id = (this.state.notice?.id ?? 0) + 1;
    this.set({ notice: { id, text, problem, stays, offer } });
    if (!stays)
      this.later(
        offer ? 8000 : 5000,
        () => this.state.notice?.id === id && this.set({ notice: null }),
      );
  }
  hush = () => this.set({ notice: null });
  /** Take away what waits to be looked at, once it is looked at. */
  seen() {
    const { notice } = this.state;
    if (notice?.stays && !notice.problem) this.hush();
  }
  /** Take away what was said about the last change. What waits to be looked at is not about it. */
  private pastIt() {
    const { notice } = this.state;
    if (!notice?.stays || notice.problem) this.hush();
  }
  /** What a film of the clip is made of, in short, to know later whether that changed. */
  digest(): string {
    // Without what is only about the clip.
    // The diagrams are compared one by one (`redrawn`).
    const { drawings: _d, brief: _b, claim: _c, knownNumbers: _k, ...clip } = this.live;
    // In the same order whenever the clip is read.
    const inOrder = (_: string, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
        : value;
    return hash(JSON.stringify(clip, inOrder));
  }
  failedTo = (error: unknown) =>
    this.say(error instanceof Error ? error.message : String(error), true);

  /** Look at the clip in another way. */
  view = (view: View) => {
    if (view === this.state.view) return;
    this.touch();
    this.pause();
    if (view !== 'scenes') {
      // The other views change the clip itself, and have no place for the comments.
      if (this.review.getState().seen !== null) this.review.look(null);
      if (this.review.getState().panel) this.review.show(false);
    }
    if (this.state.typing) {
      this.nextView = view;
      return this.stopTyping();
    }
    this.select([]);
    history.replaceState(null, '', `#${view}`);
    // A sound can only be seen beside the scenes, and its keys would do something out of sight.
    this.set({ view, sound: null });
    this.shareSoon();
  };

  // The live clip

  private opened(doc: Y.Doc, unsent: Unsent | null) {
    let whole = true;
    if (unsent) whole = resend(doc, unsent);
    let asked = false;
    doc.on('update', () => {
      if (asked) return;
      asked = true;
      // One reading for everything that comes at once.
      queueMicrotask(() => {
        asked = false;
        if (this.link.doc !== doc) return;
        // There is something to take back from now on, before the engine has said how much.
        this.set({ canUndo: true });
        this.readAgain(doc);
      });
    });
    this.live = read(doc, this.live);
    if (!this.state.opened) {
      const asked = VIEWS.find((view) => location.hash === `#${view}`);
      // Until something is drawn, the storyboard is what there is to see.
      const drawn = Object.keys(this.live.code).length > 0;
      this.set({ view: asked ?? (drawn ? 'scenes' : 'storyboard') });
    }
    this.set({ opened: true, missing: false, clip: this.live });
    void this.readMedia();
    this.readAgain(doc);
    if (this.state.scene !== null && this.at === 0) {
      this.rest(this.state.scene);
      this.tick();
    }
    if (!whole)
      this.say(
        'Someone else changed the same thing while you were away, so theirs was kept.',
        true,
      );
  }

  private readAgain(doc: Y.Doc) {
    this.live = read(doc, this.live);
    this.review.refresh(doc);
    this.show();
    this.askDepth();
    this.askFindings();
  }

  /** Put the clip, with what is dragged, on the page and in the preview. */
  private show() {
    const { draft } = this;
    const live = this.review.over(this.live);
    let clip = live;
    if (draft) {
      const timelines = { ...live.timelines };
      for (const [scene, tracks] of Object.entries(draft.tracks ?? {})) {
        const was = timelineOf(live, scene);
        const now: Record<string, Track> = { ...(was.tracks as Record<string, Track>) };
        for (const [id, track] of Object.entries(tracks)) {
          if (track) now[id] = track;
          else delete now[id];
        }
        timelines[scene] = { ...was, tracks: now };
      }
      const { length } = draft;
      const scenes = live.scenes.map((s) =>
        s.id === length?.scene ? { ...s, seconds: length.seconds } : s,
      );
      const { caption } = draft;
      const captions = caption ? withCaption(live.captions, caption) : live.captions;
      const audio = live.audio.map((cue) => ({ ...cue, ...draft.audio?.[cue.id] }));
      clip = { ...live, scenes, timelines, captions, audio };
    }
    const has = (id: string | null) => clip.scenes.some((scene) => scene.id === id);
    let { scene, elements } = this.state;
    if (this.state.opened && !has(scene)) {
      scene = spanAt(spans(clip.scenes), this.clipTime(this.state.clip))?.scene.id ?? null;
      // The page was loaded again: the person was at one.
      const was = this.state.scene === null ? sessionStorage.getItem(this.path) : null;
      if (has(was)) scene = was;
      scene ??= clip.scenes[0]?.id ?? null;
      elements = [];
    }
    // Its first drawing was taken back, and what was picked in it is gone.
    const drawn = scene === null ? undefined : this.state.clip.code[scene];
    if (scene !== null && drawn !== undefined && clip.code[scene] === undefined) {
      if (this.pickedFrom === drawn && elements.length) this.remakes(['', drawn], [[], elements]);
      elements = [];
      // A number that was being typed was for what is gone.
      this.set({ elements });
      this.pickedFrom = undefined;
      this.leaveField();
    }
    if (scene !== this.state.scene) {
      this.leaveField();
      this.pickedFrom = undefined;
    }
    const languages = Object.keys(clip.captions).sort();
    let { piece, cue, language } = this.state;
    if (!languages.includes(language)) language = languages[0] ?? language;
    if (scene !== this.state.scene) [piece, cue] = [null, null];
    const [film] = elements;
    const pieces =
      scene !== null && film !== undefined
        ? piecesOf(timelineOf(clip, scene).tracks?.[film]).length
        : 0;
    if (piece !== null && piece >= pieces) piece = null;
    const cues = scene === null ? [] : cuesOf(clip.captions[language] ?? [], scene);
    if (cue !== null && cue >= cues.length) cue = null;
    const sound = clip.audio.some((cue) => cue.id === this.state.sound) ? this.state.sound : null;
    this.set({ clip, scene, elements, piece, cue, language, sound });
    this.at = Math.min(this.at, this.lengthHere());
    if (!draft) {
      if (live === this.live) this.freshCards();
      this.mixSoon();
    }
    this.lookFor();
    this.feed();
    this.tick();
  }

  /** Change the clip in one step of undo. */
  change(edit: (doc: Y.Doc, clip: Clip) => void) {
    // What was typed when the connection went is taken when it is back.
    if (!this.editable) return void this.ready().then(() => this.change(edit));
    // Whoever goes on working has read what went wrong before.
    const working = navigator.userActivation?.isActive ?? true;
    if (working && this.state.notice?.problem && performance.now() - this.saidAt > READ)
      this.hush();
    this.touch();
    this.draft = null;
    const { doc } = this.link;
    doc.transact(() => edit(doc, this.live), 'person');
    this.readAgain(doc);
  }

  /** Show what a drag would do, without doing it yet. */
  drag(draft: Draft) {
    if (!this.editable) return;
    this.touch();
    this.draft = draft;
    this.show();
  }
  cancelDrag = () => {
    if (!this.draft) return;
    this.draft = null;
    this.show();
  };
  /** Give the scene the length that the drag shows. */
  drop = () => {
    const { length } = this.draft ?? {};
    if (length) this.setScene(length.scene, { seconds: length.seconds });
  };

  /** Give the sounds what the drag shows. */
  dropSounds = () => {
    const { audio } = this.draft ?? {};
    if (audio)
      this.change((doc) => {
        for (const [id, fields] of Object.entries(audio)) setCue(doc, id, fields);
      });
  };

  /** Let go of the tracks that are dragged. One without an id of its own gets one in the same step. */
  release = () => {
    const { draft } = this;
    const { caption } = draft ?? {};
    if (caption)
      return this.change((doc, { captions }) => {
        const { language } = caption;
        const now = { ...caption.now, check: undefined };
        const all = withCaption(captions, { ...caption, now })[language];
        if (all) setCaptions(doc, language, all);
      });
    const [entry] = Object.entries(draft?.tracks ?? {});
    if (!entry) return;
    void this.setTracks(entry[1], entry[0]).then(() => {
      if (this.draft === draft) this.cancelDrag();
    });
  };

  private askDepth() {
    const turn = ++this.turn;
    // The engine has to have the change first.
    this.later(120, () => {
      if (turn !== this.turn) return;
      studio.depth(this.path).then(
        ({ undo, redo }) =>
          turn === this.turn && this.set({ canUndo: undo > 0, canRedo: redo > 0 }),
        () => {},
      );
    });
  }

  /** Files that are only read, such as a diagram or a workbook, can have changed while the person was away. */
  private onReturn = () => this.askFindings();

  private lookingFor = 0;
  /** Ask what needs a look, once the changes come to rest. A clip with nothing drawn has no such thing. */
  private askFindings() {
    const turn = ++this.lookingFor;
    const { code, rows } = this.live;
    if (![code, rows, this.state.findings].some((each) => Object.keys(each).length)) return;
    this.later(600, () => {
      if (turn !== this.lookingFor) return;
      const show = (found: Finding[]) => {
        if (
          turn === this.lookingFor &&
          JSON.stringify(found) !== JSON.stringify(this.state.findings)
        )
          this.set({ findings: found });
      };
      // What is known at once does not wait for the scenes to be drawn. Until they are, the marks of the
      // last time stay, so that they do not blink.
      findings(this.path)
        .then((found) => {
          show([...found, ...this.state.findings.filter((had) => DRAWN.has(had.kind))]);
          return turn === this.lookingFor ? findings(this.path, true).then(show) : undefined;
        })
        .catch(() => {});
    });
  }

  /** Change rows of the clip in one step of undo. `seen` are the rows that the changes were made on. */
  changeRows = async (
    file: string,
    seen: RowsRead,
    changes: RowChange[],
    /** The columns that get another name by it. */
    names?: Map<string, string | null>,
  ): Promise<boolean> => {
    const path = `data/${file}`;
    this.underway++;
    try {
      for (;;) {
        await this.ready();
        const text = this.live.rows[path];
        if (text === undefined) return false;
        let read: RowsRead;
        try {
          const meant =
            text === seen.text ? changes : onto(changes, seen, await readRows(file, text));
          if (!meant) {
            this.say('These rows were changed meanwhile, so nothing was done. Try again.');
            return false;
          }
          read = await readRows(file, text, meant);
        } catch (error) {
          if (!(error instanceof studio.Away) || this.closed) throw error;
          await new Promise((done) => setTimeout(done, 500));
          continue;
        }
        // Someone else changed them meanwhile, so it is worked out again on theirs.
        if (this.live.rows[path] !== text || !this.editable) continue;
        if (await this.putRows(file, text, read.text, names)) return true;
      }
    } catch (error) {
      this.failedTo(error);
      return false;
    } finally {
      this.underway--;
    }
  };
  /** Write rows in the place of others, and what keeps charts on their columns. False when to try again. */
  private async putRows(
    file: string,
    was: string,
    to: string,
    names = new Map<string, string | null>(),
  ) {
    const path = `data/${file}`;
    const codes: { scene: string; source: string; now: string }[] = [];
    for (const { id: scene } of names.size ? this.live.scenes : []) {
      const source = this.live.code[scene];
      const read = this.state.compiled[scene];
      const edits = read && columnEdits(read.elements, file, names);
      if (source === undefined || !edits?.length) continue;
      const seen = read!.source === source ? undefined : read!.source;
      codes.push({ scene, source, now: (await studio.edit(scene, source, edits, seen)).source });
    }
    const same =
      this.live.rows[path] === was &&
      codes.every(({ scene, source }) => this.live.code[scene] === source);
    if (!same || !this.editable) return false;
    if (to !== was)
      this.change((doc) => {
        setRows(doc, path, to);
        for (const { scene, now } of codes) setCode(doc, scene, now);
      });
    return true;
  }
  /** Take rows that were pasted, whose columns can have other names. */
  pasteRows = async (file: string, seen: RowsRead, text: string) => {
    this.underway++;
    try {
      await this.ready();
      const { columns } = await readRows(file, text);
      const names = renamed(
        seen.columns.map(({ name }) => name),
        columns.map(({ name }) => name),
      );
      if (!(await this.putRows(file, seen.text, text, names)))
        this.say('These rows were changed meanwhile, so nothing was done. Try again.');
    } catch (error) {
      this.failedTo(error);
    } finally {
      this.underway--;
    }
  };
  setRows = (file: string, text: string) =>
    this.change((doc) => setRows(doc, `data/${file}`, text));

  /** Take back the last step, or do it again, once the engine has everything the person did. */
  step = async (way: 'undo' | 'redo', by?: 'claude') => {
    if (!this.connected) return;
    this.touch();
    // What was said about the last change is not so any more.
    this.pastIt();
    await this.nudges.rest();
    // What is asked for after this comes after it, so that it does not take that back.
    const saved = this.saved();
    const { done } = this.takeTurn();
    await saved;
    const { scene: at } = this.state;
    const before = {
      code: at === null ? undefined : this.live.code[at],
      picked: this.state.elements,
      chosen: this.chosen,
      step: 0,
    };
    const had = at === null ? null : new Set(this.elementsOf(at).map(({ id }) => id));
    try {
      // The clip can have it before or after the answer.
      this.review.stepping = performance.now() + 5000;
      const { taken, left } = await studio.step(this.path, way, by);
      this.set({ canUndo: left.undo > 0, canRedo: left.redo > 0 });
      if (!taken) {
        if (by)
          this.say(
            'The last change was made here or in the files. Press Undo to go back step by step.',
          );
        return;
      }
      const [scene] = taken.scenes;
      if (scene && taken.scenes.length === 1) void this.goOnceThere(scene);
      if (had && scene === at)
        void this.pickNew(way, scene!, had, { ...before, step: ++this.steps });
      if (taken.author !== 'person') {
        const whose = taken.author === 'claude' ? "The AI's change" : 'A change to the files';
        this.say(`${whose} was ${way === 'undo' ? 'undone' : 'done again'}.`);
      }
    } catch (error) {
      this.failedTo(error);
    } finally {
      // The next change is made on what the clip is by then.
      void this.link.heard().then(done);
    }
  };

  /** Steps that made other things of what was picked, by the code of the scene before and after each. */
  private remade: { codes: [string, string]; picks: [string[], string[]] }[] = [];
  /** Pick these again when an undo or a redo takes such a step back, or does it again. */
  remakes(codes: [string, string], picks: [string[], string[]]) {
    this.remade = [...this.remade.slice(-30), { codes, picks }];
  }

  /** How often a person has picked something, and how many steps they took back or did again. */
  private chosen = 0;
  private steps = 0;
  /** Pick what an undo or a redo brought back, as when it was first there. */
  private async pickNew(
    way: 'undo' | 'redo',
    scene: string,
    had: Set<string>,
    at: { code: string | undefined; picked: string[]; chosen: number; step: number },
  ) {
    // The change itself comes a moment after the answer.
    await new Promise((done) => setTimeout(done, 100));
    await this.caughtUp(scene);
    const { state } = this;
    if (state.scene !== scene || state.typing || state.playing || at.step !== this.steps) return;
    const code = this.live.code[scene] ?? '';
    const [to, from] = way === 'undo' ? ([0, 1] as const) : ([1, 0] as const);
    // The engine takes quick changes together, so such a step can lead to other code than it was from.
    const left = this.remade.filter(({ codes }) => codes[from] === (at.code ?? ''));
    const pickedBy = (step: (typeof this.remade)[number] | undefined) => {
      // Someone who has picked something else goes on with that.
      const theirs =
        (at.picked.length > 0 && at.picked.join() !== step?.picks[from].join()) ||
        (this.chosen !== at.chosen && state.elements.length > 0);
      const again = step?.picks[to];
      if (theirs || !again?.length || !again.every((id) => this.elementOf(id, scene))) return false;
      this.select(again);
      // What had them can be gone with the drawing.
      if (document.activeElement?.matches('body, main, [data-region]')) this.keysToScene();
      return true;
    };
    if (pickedBy(left.findLast(({ codes }) => codes[to] === code) ?? left.at(-1))) return;
    const all = this.elementsOf(scene);
    const back = all.filter(
      ({ id, parent }) => !had.has(id) && (parent === undefined || had.has(parent)),
    );
    const landed = this.remade.findLast(({ codes }) => codes[to] === code);
    if (back.length && !back.some(({ id }) => landed?.picks[to].includes(id))) {
      if (had.size && back.length < all.length && !state.elements.length)
        this.select(back.map(({ id }) => id));
    } else pickedBy(landed);
  }

  /** Go to a scene that an undo was about. One that comes back is in the clip a moment later. */
  private async goOnceThere(scene: string) {
    const [from, until] = [this.state.scene, performance.now() + 1000];
    while (!this.state.clip.scenes.some(({ id }) => id === scene)) {
      if (this.closed || performance.now() > until || this.state.scene !== from) return;
      await new Promise((done) => setTimeout(done, 20));
    }
    this.goToScene(scene);
  }

  // The kit, the code and the preview

  /** Read the kit when it is another, or its theme or the clip's own colors are. */
  private lookFor() {
    const shown = this.review.over(this.live);
    const { kit, theme, colors } = shown;
    // Letters of other scripts have fonts of their own, which come with the look.
    const wanted = `${kit}/${theme}/${JSON.stringify(colors)}/${otherLetters(shown)}`;
    if (!this.state.opened) return;
    if (this.kitFor === wanted) return this.lookOfCards();
    this.kitFor = wanted;
    // The engine reads the clip too, and may not have the change yet.
    this.later(this.state.kit ? 150 : 0, async () => {
      if (this.state.kit) await this.saved();
      if (this.closed || this.kitFor !== wanted) return;
      const seen = this.review.covers ? this.review.getState().seen : null;
      studio.kit(this.path, seen ?? undefined).then(
        (read) => {
          if (this.kitFor !== wanted) return;
          this.kitHas = wanted;
          const had = this.state.kit;
          this.set({ kit: read });
          // With only other letters, nothing else has to be drawn again.
          if (had && [had.module, had.fonts].join() === [read.module, read.fonts].join()) {
            this.post?.({ type: 'letters', letters: read.letters ?? '' });
            return this.lookOfCards();
          }
          this.post?.({ type: 'look', look: read });
          this.sent.clear();
          this.feed();
          this.lookOfCards();
        },
        (error) => {
          if (this.kitFor !== wanted) return;
          this.kitFor = '';
          this.failedTo(error);
        },
      );
    });
  }

  /** The pictures of the scenes are of the clip itself, whatever suggestion shows. */
  private lookOfCards() {
    if (this.review.covers || this.kitHas !== this.kitFor || this.cardLook === this.kitHas) return;
    this.cardLook = this.kitHas;
    this.freshCards();
  }

  /** The preview's frame is there, or there again. */
  attach(post: (message: ToFrame) => void) {
    this.post = post;
    this.sent.clear();
    this.set({ loaded: new Set() });
    if (this.state.kit) post({ type: 'look', look: this.state.kit });
    this.askDrawn();
    this.captioned = '';
    this.previews.again();
    this.feed();
    this.tick();
    return () => {
      if (this.post === post) this.post = null;
    };
  }

  /** Read again which videos and pictures the clip has. */
  readMedia = async () => {
    try {
      const { media } = await studio.allMedia(this.path);
      this.set({ media });
      this.feedFilms(true);
    } catch (error) {
      if (!(error instanceof studio.Away)) this.failedTo(error);
    }
  };
  private feedFilms(read = false) {
    const { clip, media } = this.state;
    // Beside a suggestion, the clip as it is plays too.
    const timelines = [clip, this.live].flatMap((clip) => Object.values(clip.timelines));
    const tracks = timelines.flatMap(({ tracks }) => Object.values(tracks ?? {}));
    const srcs = new Set(tracks.flatMap((track) => piecesOf(track).map(({ src }) => src)));
    const fresh = [...srcs].filter(
      (src) => !this.lookedFor.has(src) && !media.some(({ file }) => file === src),
    );
    // One that Claude just brought in is not in the list that the page has.
    if (fresh.length && !read) {
      fresh.forEach((src) => this.lookedFor.add(src));
      return void this.readMedia();
    }
    if (read || media.length) this.previews.want(srcs, media);
  }
  private feedCaptions() {
    const { clip, mix } = this.state;
    const cues = this.cuesFor(clip);
    const voiced = voicedIn(clip, mix);
    const text = JSON.stringify([cues, voiced, clip.captionLook]);
    if (text === this.captioned || !this.post) return;
    this.captioned = text;
    this.post({ type: 'captions', cues, look: clip.captionLook, voiced });
  }
  /** The captions that show over the scenes of a clip, by scene. */
  cuesFor(clip: Clip): Record<string, Caption[]> {
    const { language, captionsShow } = this.state;
    const cues: Record<string, Caption[]> = {};
    for (const cue of (captionsShow && clip.captions[language]) || [])
      (cues[cue.scene] ??= []).push(cue);
    for (const scene of Object.keys(cues)) cues[scene] = cuesOf(cues[scene], scene);
    return cues;
  }
  /** The videos that are here, by name. */
  films = () => this.previews.here();
  /** Which captions show over the scenes. */
  showCaptions = (to: { language?: string; captionsShow?: boolean }) => {
    this.set({ ...to, cue: null });
    this.feedCaptions();
  };

  /** Give the preview what it does not have yet, the scene in sight first. */
  private feed() {
    const { clip, kit, scene } = this.state;
    if (!this.post || !kit) return;
    this.feedCaptions();
    this.feedFilms();
    const order = [...clip.scenes].sort((a, b) => Number(b.id === scene) - Number(a.id === scene));
    const size = `${clip.width}x${clip.height}`;
    for (const { id, seconds } of order) {
      const code = clip.code[id];
      const timeline = timelineOf(clip, id);
      const was = this.sent.get(id);
      if (code === undefined) continue;
      const rows = usedBy(code, clip);
      const drawings = drawingsIn(code, clip.drawings);
      const key = size + code + JSON.stringify([rows, drawings]);
      if (was?.code !== key) {
        this.sent.set(id, { code: key, timeline, seconds });
        void this.compile(id, code, rows, key);
      } else if (was.timeline !== timeline || was.seconds !== seconds) {
        this.sent.set(id, { code: key, timeline, seconds });
        this.post({ type: 'timeline', id, timeline, length: seconds });
      }
    }
    for (const id of [...this.sent.keys()]) {
      if (clip.code[id] !== undefined && clip.scenes.some((s) => s.id === id)) continue;
      this.sent.delete(id);
      this.post({ type: 'gone', id });
      const loaded = new Set(this.state.loaded);
      loaded.delete(id);
      const { [id]: _, ...compiled } = this.state.compiled;
      this.set({ loaded, compiled });
    }
  }

  private async compile(id: string, source: string, rows: Record<string, string>, key: string) {
    const current = () => this.sent.get(id)?.code === key && !this.closed;
    const now = (compiled: Compiled) =>
      this.set({
        compiled: { ...this.state.compiled, [id]: compiled },
        failed: Object.fromEntries(Object.entries(this.state.failed).filter(([s]) => s !== id)),
      });
    const { elements, source: from } = this.state.compiled[id] ?? { elements: [], source };
    const kept = { elements, source: from };
    try {
      const seen = this.seenFor(id);
      const made = await studio.compile(
        this.path,
        id,
        source,
        rows,
        seen === source ? undefined : seen,
      );
      if (!current()) return;
      if ('problem' in made) return now({ ...kept, problem: made.problem });
      const names = made.pictures;
      const found = await Promise.all(names.map((src) => studio.picture(this.path, src)));
      if (!current()) return;
      now({ elements: withLines(made.elements), source });
      void this.catchUp(id, source, seen, made.ids);
      const { clip } = this.state;
      const scene = clip.scenes.find((s) => s.id === id);
      if (!scene) return;
      this.post?.({
        type: 'scene',
        scene: {
          id,
          code: made.code,
          timeline: timelineOf(clip, id),
          width: clip.width,
          height: clip.height,
          length: scene.seconds,
          pictures: Object.fromEntries(names.map((name, i) => [name, found[i]!])),
          modules: made.modules,
        },
      });
    } catch (error) {
      if (!current()) return;
      now({ ...kept, problem: error instanceof Error ? error.message : String(error) });
      // Asked again when the connection is back or the code changes.
      this.sent.delete(id);
    }
  }

  /** Keep picked what is picked, whatever others put before it. `ids` are those from `seen` to `source`. */
  private async catchUp(
    scene: string,
    source: string,
    seen: string | undefined,
    ids: Record<string, string> | null,
  ) {
    const behind = () =>
      scene === this.state.scene &&
      this.state.elements.length > 0 &&
      this.pickedFrom !== undefined &&
      this.pickedFrom !== source &&
      this.codeOf(scene) === source;
    while (behind()) {
      const from = this.pickedFrom;
      if (from !== seen || !ids) {
        const made = await studio
          .compile(this.path, scene, source, usedBy(source, this.live), from)
          .catch(() => null);
        if (!made || 'problem' in made) return;
        [seen, ids] = [from, made.ids ?? {}];
        continue;
      }
      const now = ids;
      // A row of the timeline can be of something that is gone.
      const elements = this.state.elements.flatMap((id) =>
        now[id] !== undefined ? [now[id]] : this.trackOf(id, scene) ? [id] : [],
      );
      this.pickedFrom = source;
      if (elements.join() !== this.state.elements.join()) this.set({ elements });
      this.shareSoon();
    }
  }

  heard(message: FromFrame) {
    switch (message.type) {
      case 'loaded':
        this.set({
          loaded: new Set(this.state.loaded).add(message.id),
          failed: Object.fromEntries(
            Object.entries(this.state.failed).filter(([id]) => id !== message.id),
          ),
        });
        this.tick();
        break;
      case 'failed':
        this.set({ failed: { ...this.state.failed, [message.id]: message.message } });
        if (!message.shows) {
          const loaded = new Set(this.state.loaded);
          loaded.delete(message.id);
          this.set({ loaded });
        }
        break;
      case 'boxes':
        if (message.id === this.state.scene) {
          const lines = new Set(this.elementsOf(message.id).flatMap((e) => e.lines ?? []));
          const boxes = message.boxes.filter(({ id }) => !lines.has(id));
          const { time, unseen, caption, drawn } = message;
          this.set({ boxes: { scene: message.id, time, boxes, unseen, caption }, drawn });
        }
        break;
      case 'flowed':
        this.flows.get(message.n)?.(message.lines);
        break;
      case 'typing':
        if (!this.words) break;
        this.touch();
        this.words.now = message;
        this.words.last = message;
        this.set({
          wording: true,
          written: { scene: this.words.scene, id: this.words.id, text: message.text },
        });
        clearTimeout(this.words.timer);
        this.words.timer = setTimeout(() => this.keepWords(), 700);
        break;
      case 'typed': {
        const left = (this.left = this.words);
        void this.keepWords()?.then(() => this.left === left && (this.left = null));
        this.words = null;
        this.early?.stop();
        this.set({ typing: null });
        const next = this.nextView;
        this.nextView = null;
        if (next) this.view(next);
        break;
      }
    }
  }

  private freshCards() {
    const { clip, kit } = this.state;
    if (!kit) return;
    const look = [this.cardLook, clip.width, clip.height].join();
    const cards: Record<string, string> = {};
    for (const { id, seconds } of clip.scenes) {
      const code = clip.code[id];
      if (code === undefined) continue;
      const rows = JSON.stringify([usedBy(code, clip), drawingsIn(code, clip.drawings)]);
      cards[id] = hash([look, seconds, code, rows, JSON.stringify(clip.timelines[id])].join('\n'));
    }
    if (JSON.stringify(cards) !== JSON.stringify(this.state.cards)) this.set({ cards });
  }

  // Sound

  /** What is mixed, as it is now. */
  private toMix() {
    const { fps, scenes, audio, timelines } = this.review.over(this.live);
    const clip = { version: 1, title: '', fps: Math.max(1, fps), scenes, audio };
    return { clip, timelines, wanted: JSON.stringify([clip, timelines]) };
  }

  /** Have the engine mix the sounds when something about them has changed, and play that. */
  private mixSoon() {
    // One at a time: the browser asks for only a few things at once, and the scenes are among them.
    if (this.isMixing) return;
    const { path } = this;
    const { clip, timelines, wanted } = this.toMix();
    if (!this.state.opened || wanted === this.mixedFor) return;
    this.mixedFor = wanted;
    clearTimeout(this.mixing);
    const current = () => wanted === this.mixedFor && !this.closed;
    // Several changes in a row are mixed once.
    this.mixing = setTimeout(() => {
      this.isMixing = true;
      let failed = false;
      studio
        .mix(path, clip, timelines)
        .then(async (mix) => {
          if (!current()) return;
          this.set({ mix });
          if (mix.key === this.loadedKey) return;
          // Taken down before it is there, since what is asked for last is what is heard.
          this.loadedKey = mix.key;
          await this.speaker.load(mix.key && studio.soundUrl(mix.key)).catch((error: unknown) => {
            this.loadedKey = undefined;
            throw error;
          });
          if (current()) this.sound();
        })
        // Asked again when the connection is back or something changes.
        .catch(() => {
          failed = current();
          if (failed) this.mixedFor = '';
        })
        .finally(() => {
          this.isMixing = false;
          // What changed meanwhile. The same is not tried again at once when it failed.
          if (!this.closed && !(failed && this.toMix().wanted === wanted)) this.mixSoon();
        });
    }, 250);
  }

  /** Mix again what may have changed in the files. The engine knows when nothing has. */
  private mixAgain() {
    this.mixedFor = '';
    if (!this.draft) this.mixSoon();
  }

  /** Know a recording that was just kept, before the engine has mixed it. */
  addRecording(src: string, recording: Recording) {
    const { mix } = this.state;
    this.set({ mix: { ...mix, recordings: { ...mix.recordings, [src]: recording } } });
  }

  /** Have the sound where the playhead is. */
  private sound() {
    const { playing, hearing } = this.state;
    const span = this.spanHere();
    const heard = playing && hearing && !this.recording;
    this.speaker.follow(span ? span.start + this.at : null, heard);
  }

  toggleHearing = () => {
    const hearing = !this.state.hearing;
    this.set({ hearing });
    keep(HEARING, String(hearing));
    this.sound();
  };

  pickSound = (sound: string) => {
    this.select([]);
    this.set({ sound });
  };

  /** The person starts or stops to speak into the microphone. */
  record = (on: boolean) => {
    if (this.recording === on) return;
    this.recording = on;
    this.pause();
  };
  /** Play a scene from its beginning, once, and stay at its end. */
  present = (scene: string) => {
    this.pause();
    this.place(scene, 0);
    this.tick();
    const length = this.lengthHere();
    this.play({ until: length, back: length });
  };

  // Time

  onTime = (fn: (at: number) => void) => {
    this.timeListeners.add(fn);
    fn(this.at);
    return () => void this.timeListeners.delete(fn);
  };
  /** Seconds from the start of the scene in the preview. */
  get time() {
    return this.at;
  }
  private lengthHere() {
    return this.state.clip.scenes.find((s) => s.id === this.state.scene)?.seconds ?? 0;
  }
  private spanHere(clip = this.state.clip): Span | undefined {
    return spans(clip.scenes).find((span) => span.scene.id === this.state.scene);
  }
  /** Seconds from the start of the clip. A hidden scene has no place in it, and counts as the start. */
  clipTime(clip = this.state.clip) {
    return (this.spanHere(clip)?.start ?? 0) + this.at;
  }

  /** The scene that still shows while this one takes over from it. Not while the person works on this one. */
  private takenOver(): Extract<ToFrame, { type: 'show' }>['over'] {
    const { scene, clip, playing, elements, typing } = this.state;
    if (!playing && (elements.length || typing)) return null;
    const all = spans(clip.scenes);
    const index = all.findIndex((span) => span.scene.id === scene);
    const before = all[index - 1]?.scene;
    const begins = before && beginsOf(all[index]!.scene);
    if (!begins) return null;
    const part = partAt(begins, all[index]!.scene.seconds, this.at);
    if (part >= 1) return null;
    return {
      id: before.id,
      time: Math.max(0, before.seconds - 1 / clip.fps),
      ...takingOf(begins, part, clip),
    };
  }
  /** Tell everyone what time it is. */
  private tick() {
    const { scene, playing } = this.state;
    this.post?.({
      type: 'show',
      id: scene,
      time: this.at,
      still: !playing,
      over: this.takenOver(),
    });
    this.timeListeners.forEach((fn) => fn(this.at));
    this.sound();
    if (!playing) this.shareSoon();
  }
  private sharing = false;
  private shareSoon() {
    if (this.sharing) return;
    this.sharing = true;
    this.later(200, () => {
      this.sharing = false;
      const { scene, elements, sound, view } = this.state;
      this.link.share({
        view,
        scene,
        elements,
        ...(sound && { sound }),
        time: ms(this.at),
        at: this.touchedAt,
      });
    });
  }

  private place(scene: string, at: number) {
    const { clip } = this.state;
    this.resting = false;
    const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
    this.at = Math.min(Math.max(0, onFrame(at, clip.fps)), length);
    if (scene !== this.state.scene) {
      this.leaveField(scene);
      this.pickedFrom = undefined;
      this.set({
        scene,
        elements: [],
        piece: null,
        cue: null,
        boxes: { scene, boxes: [], caption: null },
      });
      this.stopTyping();
    }
  }

  /** Move the playhead to a time of the scene in the preview. */
  seek = (at: number) => {
    this.touch();
    this.pause();
    if (this.state.scene !== null) this.place(this.state.scene, at);
    this.tick();
  };
  /** Move it to a time of the clip. */
  goTo = (time: number) => {
    this.touch();
    const span = spanAt(spans(this.state.clip.scenes), time);
    const scene = span?.scene.id ?? this.state.clip.scenes[0]?.id;
    this.pause();
    if (scene !== undefined) this.place(scene, span ? time - span.start : 0);
    this.tick();
  };
  /** What the timeline shows of the scene: how much larger than all of it, and from which part of it. */
  zoomed = () => {
    const { zoom, scene } = this.state;
    return zoom?.scene === scene ? zoom : { scene, scale: 1, from: 0 };
  };
  /** Zoom the timeline by a factor, so that the time at `around`, a part of the scene, stays there. */
  zoomTimeline = (by: number, around?: number) => {
    const { scene, clip } = this.state;
    const length = clip.scenes.find((s) => s.id === scene)?.seconds;
    if (!length) return;
    const was = this.zoomed();
    const most = Math.max(1, length / 0.5);
    const scale = Math.min(most, Math.max(1, was.scale * by));
    const at = around ?? Math.min(1, this.time / length);
    // Where in what shows that time is. One out of sight comes to the middle.
    const seen = (at - was.from) * was.scale;
    const place = seen >= 0 && seen <= 1 ? seen : 0.5;
    this.panTimeline(at - place / scale, scale);
  };
  panTimeline = (from: number, scale = this.zoomed().scale) => {
    const kept = Math.min(1 - 1 / scale, Math.max(0, from));
    this.set({ zoom: scale > 1.001 ? { scene: this.state.scene, scale, from: kept } : null });
  };

  goToScene = (scene: string, at?: number) => {
    this.touch();
    if (scene === this.state.scene && at === undefined) return;
    this.pause();
    if (at === undefined) this.rest(scene);
    else this.place(scene, at);
    this.tick();
  };
  /** Go to a scene, which is then what the keys and the panel are about. */
  pickScene = (scene: string) => {
    this.goToScene(scene);
    this.select([]);
  };
  /**
   * Whether a drag of an element says where it is at this moment, and not where all of its way is: the
   * person has gone to a time, and it moves from one place to another.
   */
  movesHere = (id: string) => !this.resting && pointsOf(this.trackOf(id)).length > 0;
  /**
   * Go to when everything that is picked has arrived, and wait for where it is then. False when the scene
   * did not say so in time, as on a computer that is very busy.
   */
  atRest = async (): Promise<boolean> => {
    const { scene, elements } = this.state;
    if (scene === null || !elements.some((id) => this.trackOf(id))) return true;
    if (!this.resting || this.state.playing) {
      this.pause();
      this.rest(scene);
      this.tick();
    }
    const known = () => this.state.boxes.scene === scene && this.state.boxes.time === this.at;
    const until = performance.now() + 5000;
    while (!known() && performance.now() < until && !this.closed)
      await new Promise((done) => setTimeout(done, 16));
    return known();
  };
  /** Show a scene as it looks best. */
  private rest(scene: string) {
    const length = this.state.clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
    this.place(scene, landed(this.tracksOf(scene), length));
    this.resting = true;
  }
  /** Step by frames, on into the scene before or after. */
  byFrames = (n: number) => {
    const { fps } = this.state.clip;
    const span = this.spanHere();
    this.touch();
    if (!span) return this.seek(this.at + n / fps);
    const time = span.start + this.at + n / fps;
    this.goTo(Math.min(Math.max(0, time), lengthOf(this.state.clip.scenes)));
  };

  toggle = () => (this.state.playing ? this.pause() : this.play());
  pause = () => {
    cancelAnimationFrame(this.frame);
    this.replay = null;
    if (!this.state.playing) return;
    this.set({ playing: false });
    this.tick();
  };
  play = (until?: { until: number; back: number }) => {
    const { clip, scene, loop } = this.state;
    if (scene === null || this.state.playing) return;
    if (!until) this.touch();
    const ended = this.at >= this.lengthHere() - 0.5 / clip.fps;
    // The whole screen is for the clip.
    const plain = until || loop || document.fullscreenElement;
    const seen = plain ? null : this.review.plays(scene, this.at, this.resting || ended);
    if (seen) {
      // What is suggested, up to the end of its scene, and back to where it was looked at.
      this.place(scene, seen.from);
      // Before can end at another time than after, and one can turn into the other on the way.
      until = { until: Infinity, back: seen.back };
    }
    this.stopTyping();
    if (this.resting && !until) this.place(scene, 0);
    const last = spans(clip.scenes).at(-1);
    const over = this.at >= this.lengthHere() - 0.5 / clip.fps;
    const ends = !this.spanHere() || last?.scene.id === scene;
    if (over && loop) this.place(scene, 0);
    else if (over && ends && !this.spanHere()) this.place(scene, 0);
    else if (over && ends) this.place(spans(clip.scenes)[0]!.scene.id, 0);
    this.replay = until ?? null;
    this.set({ playing: true, typing: null });
    let before = performance.now();
    let exact = this.at;
    const run = (now: number) => {
      if (!this.state.playing) return;
      // After a pause of the whole page, as when the window was hidden, it goes on from where it was.
      exact += Math.min(0.25, Math.max(0, now - before) / 1000);
      before = now;
      const length = this.lengthHere();
      const { replay } = this;
      if (replay && exact >= Math.min(replay.until, length)) {
        this.pause();
        this.place(this.state.scene!, replay.back);
        return this.tick();
      }
      if (exact >= length) {
        const all = spans(this.state.clip.scenes);
        const here = all.findIndex((s) => s.scene.id === this.state.scene);
        const next = this.state.loop ? this.state.scene : all[here + 1]?.scene.id;
        if (next == null || (here < 0 && !this.state.loop)) {
          this.place(this.state.scene!, length);
          return this.pause();
        }
        exact -= length;
        this.place(next, 0);
      }
      const at = Math.floor(exact * clip.fps + 0.001) / clip.fps;
      if (at !== this.at) {
        this.at = at;
        this.tick();
      }
      this.frame = requestAnimationFrame(run);
    };
    this.frame = requestAnimationFrame(run);
  };
  toggleLoop = () => this.set({ loop: !this.state.loop });

  // Claude

  touch = () => {
    this.touched = performance.now();
    this.touchedAt = Date.now();
  };

  /** The person is at this page again. */
  back = () => {
    this.mixAgain();
    this.touchedAt = Date.now();
    this.shareSoon();
    if (this.state.opened) void this.readMedia();
  };

  private sawClaude(claude: AtWork | null) {
    const before = this.state.claude;
    this.set({ claude });
    if (!claude?.changed || claude.turn === before?.turn || !claude.scene) return;
    this.mixAgain();
    const marked = { scene: claude.scene, elements: claude.elements ?? [] };
    this.set({ marked });
    this.later(MARKED, () => this.state.marked === marked && this.set({ marked: null }));
    // The change and its mark come one after the other.
    this.later(350, () => this.replayChange(marked));
  }

  /** Play the seconds that Claude changed, once, unless the person is busy or looks at another scene. */
  private replayChange({ scene, elements }: { scene: string; elements: string[] }) {
    const { state } = this;
    const busy = state.playing || state.typing || this.draft || this.recording;
    if (busy || scene !== state.scene || performance.now() - this.touched < IDLE) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.playMoves(elements);
  }

  // What is picked

  select = (elements: string[], piece: number | null = null) => {
    this.touch();
    this.chosen++;
    if (this.state.typing && !elements.includes(this.state.typing)) this.stopTyping();
    this.leaveField();
    void this.nudges.rest();
    const { scene } = this.state;
    this.pickedFrom = scene === null ? undefined : this.codeOf(scene);
    this.set({ elements, piece, cue: null, sound: null });
    this.pickedSince = true;
    // The scene before does not show behind what is worked on.
    if (!this.state.playing) this.tick();
    else this.shareSoon();
  };
  /** Pick elements that an edit just made, which the page has not read from the code yet. */
  pickMade = (ids: string[], { source }: Pick<studio.Edited, 'source'>) => {
    this.select(ids);
    this.pickedSince = false;
    this.pickedFrom = source;
    // The keys are for what was made, and not for the button that made it any more.
    this.keysToScene();
  };
  private keysToScene() {
    setTimeout(() => {
      if (!typesIn(document.activeElement) && !this.state.typing)
        document.getElementById('mc-frame')?.focus({ preventScroll: true });
    }, 60);
  }
  /** Pick a caption of the scene. */
  pickCue = (cue: number | null) => {
    if (cue !== null) this.select([]);
    this.set({ cue });
  };
  /** Pick a caption, to type its words on the right. */
  typeCue = async (cue: number, isNew = false) => {
    this.pickCue(cue);
    const field = () =>
      document.querySelector<HTMLTextAreaElement>(
        `.mc-caption:nth-child(${cue + 1})[data-on] textarea`,
      );
    const focus = () => {
      const at = field();
      at?.scrollIntoView({ block: 'nearest' });
      at?.focus();
    };
    // The page is drawn before the next key comes, which is for the caption and no shortcut. The place of a new
    // one can have had another caption until then.
    const drawn = () => !!field() && !(isNew && field()!.value);
    for (let i = 0; i < 20 && !drawn(); i++) await Promise.resolve();
    if (drawn()) focus();
    // A menu that closes gives the focus back, and another scene takes a moment.
    setTimeout(() => {
      if (this.state.cue === cue && document.activeElement !== field()) focus();
    }, 60);
  };
  /** Pick everything on the scene, but for its background. */
  selectAll = () => {
    const { scene, clip } = this.state;
    if (scene === null) return;
    const all = this.elementsOf(scene);
    const holder = holderOf(all);
    const top = all.filter((e) =>
      holder ? e.parent === holder.id : e.parent === undefined && !e.component,
    );
    this.select(top.filter((e) => !isBackground(e, clip)).map(({ id }) => id));
    // The keys are for them now, and not for the scene's card.
    if (this.state.view === 'scenes')
      document.getElementById('mc-frame')?.focus({ preventScroll: true });
  };
  /** What is typed in a field belongs to what was picked, so it is taken before that changes. */
  private leaveField(to?: string) {
    const at = document.activeElement;
    // A field of the scene that is gone to is where the person is now.
    if (to !== undefined && at?.closest<HTMLElement>('[data-scene]')?.dataset.scene === to) return;
    // A line that is dragged goes from scene to scene, and keeps the keys.
    if ((at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && typesIn(at))
      at.blur();
  }
  /** Keep what is picked when it has other ids now. */
  private follow({ ids, source }: studio.Edited, scene: string, seen: string | undefined) {
    // When someone else's code came first, the pick has moved on with that.
    if (scene !== this.state.scene || seen !== this.pickedFrom) return;
    this.pickedFrom = source;
    const elements = this.state.elements.map((id) => ids[id] ?? id);
    if (elements.join() === this.state.elements.join()) return;
    this.set({ elements });
    this.shareSoon();
  }
  /** Pick one more, or let go of it. */
  toggleElement = (id: string) => {
    const { elements } = this.state;
    this.select(elements.includes(id) ? elements.filter((e) => e !== id) : [...elements, id]);
  };

  /** The code that the elements on the page are read from. */
  private codeOf(scene: string) {
    return this.state.compiled[scene]?.source;
  }
  /** The code that these ids are from. Those of what is picked can be ahead of the page or behind it. */
  seenFor(scene: string, ids = this.state.elements) {
    const { scene: here, elements } = this.state;
    const picked = scene === here && ids.length > 0 && ids.every((id) => elements.includes(id));
    return (picked ? this.pickedFrom : undefined) ?? this.codeOf(scene);
  }
  /** The elements of a scene, as the page has read them from its code. */
  elementsOf(scene: string): studio.Element[] {
    return this.state.compiled[scene]?.elements ?? [];
  }
  elementOf(id: string, scene = this.state.scene): studio.Element | undefined {
    return scene === null
      ? undefined
      : this.state.compiled[scene]?.elements.find((element) => element.id === id);
  }
  trackOf(id: string, scene = this.state.scene): Track | undefined {
    if (scene === null) return undefined;
    return this.tracksOf(scene)[id];
  }

  // Words

  /** Let the person type over an element's words where they are. */
  startTyping = (id: string, copy = 0) => {
    const element = this.elementOf(id);
    if (!this.editable || !element) {
      this.early?.stop();
      if (element?.texts.length)
        this.say(
          this.connected
            ? 'This is the clip as suggested. Accept it or go back to change words.'
            : 'The canvas has stopped, so words cannot be changed until it is back.',
        );
      return;
    }
    if (!element.text) {
      this.early?.stop();
      if (element.texts.length) this.say('Change these words on the right, piece by piece.');
      else if (element.name === 'text')
        this.say(
          'This text is worked out by the scene. Change its numbers on the right, or ask the AI.',
        );
      return;
    }
    this.pause();
    this.select([id]);
    const text = element.texts[0] ?? '';
    // Where its code says its place, that can follow what is typed.
    const moves = says(element, 'x') && says(element, 'y') && (!element.lines || !!element.level);
    this.words = {
      scene: this.state.scene!,
      id,
      seen: this.pickedFrom,
      lined: true,
      lines: element.lines ?? [],
      kept: text,
      wrap: widthOf(element),
      now: null,
      last: null,
      writing: Promise.resolve(),
    };
    this.set({ typing: id });
    if (!this.early) this.expectWords();
    const early = this.early!;
    this.post?.({ type: 'type', id, copy, text, typed: early.typed, moves });
    early.open = true;
    if (early.over) this.stopTyping();
  };
  /**
   * The page is left. What is on its way to the engine may not get there with the connection, so it is sent again,
   * and what is typed and not in the code yet goes to the engine too, which puts it there.
   */
  leaves = () => {
    if (this.state.scene !== null) sessionStorage.setItem(this.path, this.state.scene);
    const left: studio.LeftWords[] = [];
    for (const words of [this.words ?? this.left, this.aside]) {
      // What is on its way to the code goes too, since the page may not hear the answer any more.
      if (!words?.last || words.last.text === words.kept) continue;
      const { scene } = words;
      const seen = words.seen ?? this.codeOf(scene);
      if (seen !== undefined) left.push({ scene, seen, edits: wordingEdits(words, words.last) });
    }
    const update = this.link.unconfirmed();
    if (update || left.length) studio.leaveWith(this.path, update, left);
  };
  /** Put what is typed so far into the code, so that it is not lost with the page. */
  private keepWords = (words = this.words) => {
    if (!words) return;
    clearTimeout(words.timer);
    words.writing = words.writing.then(async () => {
      // A letter that came meanwhile has lines of its own to wait for.
      for (let flowing; flowing !== words.flowing;) await (flowing = words.flowing);
      const { now, scene, id, lines, seen } = words;
      words.now = null;
      if (now && now.text !== words.kept) {
        const edited = await this.edit(scene, wordingEdits(words, now), undefined, seen);
        words.refused = !edited;
        if (edited) {
          this.follow(edited, scene, seen);
          words.kept = now.text;
          words.wrap = now.wrap;
          words.seen = edited.source;
          words.id = edited.ids[id] ?? id;
          const { written } = this.state;
          if (written?.id === id) this.set({ written: { ...written, id: words.id } });
          words.lines = [
            ...lines.flatMap((line) => edited.ids[line] ?? []),
            ...edited.created.flatMap((line) => line ?? []),
          ];
        }
      }
      if (words.refused && words !== this.words && !words.now) {
        // The scene goes back to the words that it has.
        words.refused = false;
        this.tell({ type: 'carry', scene, moves: {} });
      }
      if (!this.words?.now && !this.aside?.now) this.set({ wording: false });
      if (!words.now) void this.shows(this.state.written);
    });
    return words.writing;
  };
  /** Words that are typed in a field beside the scene. The scene has them at once. */
  typeAside = (scene: string, id: string, text: string, run?: number) => {
    let words = this.aside;
    // It is the same text until the field is left, though it gets another id when the code around it changes.
    if (words?.scene !== scene || words.run !== run || !(words.open || words.id === id)) {
      this.doneAside();
      const element = this.elementOf(id, scene);
      if (!element) return;
      words = this.aside = {
        open: true,
        scene,
        id,
        run,
        lined: element.name === 'text' && !!element.text,
        seen: this.seenFor(scene, [id]),
        lines: element.lines ?? [],
        kept: element.texts[run ?? 0] ?? '',
        wrap: widthOf(element),
        now: null,
        last: null,
        writing: Promise.resolve(),
      };
    }
    words.open = true;
    const element = this.elementOf(id, scene);
    const x = (element && numberOf(element, 'x')) ?? null;
    words.now = words.last = { text, x, wrap: words.wrap };
    this.set({ wording: true, ...(run === undefined && { written: { scene, id, text } }) });
    if (words.lined) words.flowing = this.breakLines(words, words.last);
    clearTimeout(words.timer);
    words.timer = setTimeout(() => void this.keepWords(words), words.lined ? 700 : 400);
  };
  /** The person has left the field. */
  doneAside = () => {
    const words = this.aside;
    if (!words) return;
    words.open = false;
    void this.keepWords(words)?.then(() => {
      if (this.aside === words && !words.now && !words.open) this.aside = null;
    });
  };
  /** Have the frame draw what is typed beside it, and say where its lines break. */
  private async breakLines(words: Wording, typed: Typed) {
    const ask = () => this.flow({ id: words.id, text: typed.text, shows: true });
    let found = await ask();
    if (!found && words.last === typed) {
      // The frame may not have the code yet that this id is from.
      await this.caughtUp(words.scene);
      found = await ask();
    }
    if (!found || words.last !== typed) return;
    if (words.now === typed) words.now = found;
    words.last = found;
  }
  /** What was typed is in the code, or could not be, so the scene says it itself. */
  private async shows(written: State['written']) {
    if (!written) return;
    await this.caughtUp(written.scene);
    if (this.state.written === written) this.set({ written: null });
  }
  /** From now on, letters are for a text that is about to be there, and not shortcuts. */
  expectWords() {
    // It is expected already since the menu was pressed, and the first letters may be there.
    if (this.early && !this.early.open && !this.early.over) return this.early.stop;
    this.early?.stop();
    const typed = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      // Someone who went on to a field types there. That of a menu that is closing is none.
      const field = (e.target as Element).closest?.('input, textarea, select, [contenteditable]');
      if (field && !field.closest('[data-state="closed"]')) return;
      const letter = e.key.length === 1;
      const ends = e.key === 'Escape';
      const more = letter ? e.key : e.key === 'Enter' ? '\n' : '';
      if (!more && !ends && e.key !== 'Backspace') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (ends) {
        // The keys are the page's again, and what was typed goes in once the field is there.
        early.over = true;
        removeEventListener('keydown', typed, true);
        return this.stopTyping();
      }
      if (early.open) this.post?.({ type: 'more', text: more });
      else early.typed = more ? early.typed + more : early.typed.slice(0, -1);
    };
    const early = {
      typed: '',
      open: false,
      over: false,
      stop: () => {
        removeEventListener('keydown', typed, true);
        if (this.early === early) this.early = null;
      },
    };
    this.early = early;
    addEventListener('keydown', typed, true);
    return early.stop;
  }
  /** Let the person type over a text that was just made, once it shows. In a long clip that can take a while. */
  async typeOnceThere(id: string) {
    const until = performance.now() + 60_000;
    const { scene } = this.state;
    const { early } = this;
    /** Since when the scene shows, without the text. It is out of sight there, so there is no field for it. */
    let shown = Infinity;
    const hopeless = () => {
      const { failed, loaded } = this.state;
      if (scene === null || failed[scene] !== undefined) return true;
      if (!loaded.has(scene) || !this.elementOf(id)) shown = Infinity;
      else shown = Math.min(shown, performance.now());
      return performance.now() > shown + 5000;
    };
    const there = () =>
      this.elementOf(id)?.text && this.state.boxes.boxes.some((box) => box.id === id);
    while (!there()) {
      const { elements } = this.state;
      const gone = this.state.scene !== scene || elements.join() !== id;
      // Escape before the field is there: the words go in as they are.
      const enough = early?.over || hopeless() || performance.now() > until;
      if (this.closed || gone || enough) {
        early?.stop();
        // What was typed until then is not lost.
        if (scene !== null && early?.typed && this.live.code[scene]?.includes(`"${id}"`)) {
          const element = this.elementOf(id, scene);
          const x = (element && numberOf(element, 'x')) ?? null;
          await this.edit(scene, wordsEdits(id, [], early.typed, x, element?.texts[0] ?? ''));
        }
        return;
      }
      await new Promise((done) => setTimeout(done, 20));
    }
    this.startTyping(id);
  }
  stopTyping = () => {
    if (this.state.typing) this.post?.({ type: 'typed' });
  };

  /**
   * Edit the scene's code, and what else belongs to the same step. Edits are done in the order in which they
   * were asked for, so that of two colors for one thing the last one stays.
   */
  async edit(
    scene: string,
    edits: studio.Edit[],
    also?: (doc: Y.Doc, edited: studio.Edited) => void,
    /** The code that the ids are from. */
    seen = this.seenFor(scene, edits.flatMap(studio.idsOf)),
  ): Promise<studio.Edited | null> {
    this.underway++;
    const { before, done } = this.takeTurn();
    try {
      await before;
      for (;;) {
        // What was asked while the connection is away is done when it is back.
        await this.ready();
        const source = this.live.code[scene];
        if (source === undefined) return null;
        let edited: studio.Edited;
        try {
          edited = await studio.edit(scene, source, edits, seen === source ? undefined : seen);
        } catch (error) {
          if (!(error instanceof studio.Away) || this.closed) throw error;
          // The engine did not answer, which the live connection is about to say too.
          await new Promise((done) => setTimeout(done, 500));
          continue;
        }
        // Someone else changed the code meanwhile, so it is worked out again on theirs.
        if (this.live.code[scene] !== source || !this.editable) continue;
        this.change((doc) => {
          setCode(doc, scene, edited.source);
          also?.(doc, edited);
        });
        return edited;
      }
    } catch (error) {
      this.failedTo(error);
      return null;
    } finally {
      this.underway--;
      done();
    }
  }

  private flows = new Map<number, (lines: Lines | null) => void>();
  private flowsAsked = 0;
  /** The lines that a text of the scene in sight has with other words, letters or another width. */
  flow = (of: Omit<Extract<ToFrame, { type: 'flow' }>, 'type' | 'n'>) =>
    new Promise<Lines | null>((done) => {
      const n = ++this.flowsAsked;
      const over = (lines: Lines | null) => {
        clearTimeout(late);
        this.flows.delete(n);
        done(lines);
      };
      const late = setTimeout(() => over(null), 1000);
      this.flows.set(n, over);
      if (this.post) this.post({ type: 'flow', n, ...of });
      else over(null);
    });
  /** What gives a text other lines because its letters or its width are others. */
  async flowed(
    element: studio.Element,
    to: { size?: number; wrap?: number; x?: number },
  ): Promise<studio.Edit[]> {
    const { id, lines = [] } = element;
    const was = element.texts[0] ?? '';
    const found = await this.flow({ ...to, id, text: flat(was) });
    if (!found) return [];
    return [
      ...(found.text === was ? [] : wordsEdits(id, lines, found.text, found.x, was)),
      ...wrapEdits(id, widthOf(element), found.wrap),
    ];
  }

  /** Edit what is picked, or was when it began, in one step, and keep it picked. */
  editPicked = async (
    edits: studio.Edit[],
    { scene, elements }: Pick<State, 'scene' | 'elements'> = this.state,
  ) => {
    if (scene === null || !edits.length) return;
    // What the arrow keys did is a step of its own, before this one.
    await this.nudges.rest();
    const seen = this.seenFor(scene, elements);
    const edited = await this.edit(scene, edits, undefined, seen);
    if (edited) this.follow(edited, scene, seen);
  };

  // Timing

  /** Set how elements move, in one step. One without an id of its own gets one first. */
  setTracks = async (tracks: Record<string, Track | null>, scene = this.state.scene) => {
    if (scene === null) return;
    const loose = Object.keys(tracks).filter((id) => {
      const element = this.elementOf(id, scene);
      return element && !element.pinned;
    });
    const write = (doc: Y.Doc, ids: Record<string, string> = {}) => {
      for (const [id, track] of Object.entries(tracks)) setTrack(doc, scene, ids[id] ?? id, track);
    };
    if (!loose.length) return this.change((doc) => write(doc));
    const seen = this.seenFor(scene, Object.keys(tracks));
    const edited = await this.edit(
      scene,
      loose.map((id) => ({ op: 'pin', id })),
      (doc, { ids }) => write(doc, ids),
      seen,
    );
    if (edited) this.follow(edited, scene, seen);
  };
  setTrack = (id: string, track: Track | null) => this.setTracks({ [id]: track });

  /** Until the page has read the elements from the code as it is now. */
  async caughtUp(scene: string) {
    const until = performance.now() + 3000;
    while (!this.closed && performance.now() < until) {
      const read = this.state.compiled[scene];
      if (!this.underway && (read?.problem || read?.source === this.live.code[scene])) return;
      await new Promise((done) => setTimeout(done, 20));
    }
  }

  /**
   * Write where elements went, in one step: in the code, and for those whose place code works out, by
   * `shifts` in their tracks. `tracks` are others that go with it. Answers whether anything was written.
   */
  arrange = async (
    scene: string,
    edits: studio.Edit[],
    shifts: Record<string, Point>,
    others: Record<string, Track> = {},
  ) => {
    const tracks = {
      ...others,
      ...Object.fromEntries(
        Object.entries(shifts).map(([id, by]) => [
          id,
          shifted(others[id] ?? this.trackOf(id, scene) ?? {}, by),
        ]),
      ),
    };
    const moved = Object.keys(tracks);
    if (!edits.length && !moved.length) return false;
    const write = (doc: Y.Doc, ids: Record<string, string> = {}) => {
      for (const [id, track] of Object.entries(tracks)) setTrack(doc, scene, ids[id] ?? id, track);
    };
    const loose = moved.filter((id) => this.elementOf(id, scene)?.pinned === false);
    const all = [...edits, ...loose.map((id): studio.Edit => ({ op: 'pin', id }))];
    if (!all.length) {
      this.change((doc) => write(doc));
      return true;
    }
    const ids = [...new Set(all.flatMap(studio.idsOf))];
    const seen = this.seenFor(scene, ids);
    const edited = await this.edit(scene, all, (doc, { ids }) => write(doc, ids), seen);
    if (edited) this.follow(edited, scene, seen);
    return edited !== null;
  };

  /** Change the track of everything picked, in one step. */
  changePicked = (how: (track: Track, id: string) => Track) => {
    const { elements } = this.state;
    if (elements.length)
      void this.setTracks(
        Object.fromEntries(elements.map((id) => [id, how(this.trackOf(id) ?? {}, id)])),
      );
  };
  /** Have what is picked arrive at the playhead. */
  arriveHere = () =>
    this.changePicked((track) => ({
      ...track,
      enter: { dur: 0.5, preset: 'fade', ...track.enter, at: this.at },
    }));
  /** Have it be gone by the playhead. */
  leaveHere = () =>
    this.changePicked((track) => {
      const dur = Math.min(track.exit?.dur ?? 0.4, this.at);
      return { ...track, exit: { preset: 'fade', ...track.exit, dur, at: ms(this.at - dur) } };
    });
  /** Move the timing of what is picked by some frames, all by as much as there is room for. */
  nudge = (frames: number) => {
    const { fps } = this.state.clip;
    const length = this.lengthHere();
    const moved = this.state.elements.filter((id) => moving(this.trackOf(id)));
    if (!moved.length) return;
    // From frame to frame, so that many small steps do not add up to something in between.
    const first = Math.min(...moved.map((id) => moving(this.trackOf(id))![0]));
    const by = onFrame(first + frames / fps, fps) - first;
    void this.setTracks(shiftedAll(moved, (id) => this.trackOf(id), by, length));
  };

  /** Play the seconds in which something of what is picked moves. */
  playPicked = () => {
    const { scene, elements } = this.state;
    if (scene) this.playMoves(elements.length ? elements : Object.keys(this.tracksOf(scene)));
  };
  private tracksOf(scene: string) {
    return timelineOf(this.state.clip, scene).tracks as Record<string, Track>;
  }
  private playMoves(elements: string[]) {
    const { scene } = this.state;
    if (scene === null) return;
    const ranges = elements.flatMap((id) => {
      const range = moving(this.trackOf(id));
      return range ? [range] : [];
    });
    if (!ranges.length) return;
    this.pause();
    const back = this.at;
    this.place(scene, Math.max(0, Math.min(...ranges.map(([from]) => from)) - 0.25));
    this.play({ until: Math.max(...ranges.map(([, to]) => to)) + 0.25, back });
  }

  // Elements

  removeElements = () => {
    const { scene, elements } = this.state;
    if (scene === null || !elements.length) return;
    const all = this.state.compiled[scene]?.elements ?? [];
    const parents = new Map(all.map(({ id, parent }) => [id, parent]));
    const inside = (id: string) => {
      for (let at = parents.get(id); at !== undefined; at = parents.get(at))
        if (elements.includes(at)) return true;
      return false;
    };
    // What is inside goes with what is around it, and so does the timing of both.
    const ids = elements.filter((id) => parents.has(id) && !inside(id));
    const gone = [...new Set([...elements, ...[...parents.keys()].filter(inside)])];
    const clear = (doc: Y.Doc) => gone.forEach((id) => setTrack(doc, scene, id, null));
    this.select([]);
    if (!ids.length) return this.change(clear);
    void this.edit(
      scene,
      ids.map((id) => ({ op: 'remove', id })),
      clear,
    );
  };

  // Scenes

  private numbered() {
    const names = new Set(this.live.scenes.map((s) => s.name));
    for (let n = this.live.scenes.length + 1; ; n++)
      if (!names.has(`Scene ${n}`)) return `Scene ${n}`;
  }
  addScene = () => {
    const { scenes } = this.live;
    const name = this.numbered();
    const id = freshSceneId(name, scenes);
    const here = scenes.findIndex((s) => s.id === this.state.scene);
    const index = here < 0 ? scenes.length : here + 1;
    this.change((doc, clip) => addScene(doc, clip, index, { id, name, seconds: 4 }));
    // The panel is about the new one, and not about a sound that was picked.
    this.pickScene(id);
    return id;
  };
  duplicateScene = (from: string) => {
    const index = this.live.scenes.findIndex((s) => s.id === from);
    const scene = this.live.scenes[index];
    if (!scene) return;
    const name = `${scene.name} copy`;
    const id = freshSceneId(name, this.live.scenes);
    this.change((doc, clip) =>
      addScene(doc, clip, index + 1, { ...scene, id, name, merged: undefined }, from),
    );
    this.goToScene(id);
  };
  removeScene = (id: string) => {
    const { scenes } = this.live;
    const index = scenes.findIndex((s) => s.id === id);
    if (index < 0) return;
    const next = scenes[index + 1] ?? scenes[index - 1];
    if (this.state.scene === id && next) this.goToScene(next.id);
    this.change((doc, clip) => removeScene(doc, clip, id));
  };
  setScene = (id: string, fields: Partial<Scene>) =>
    this.change((doc) => setScene(doc, id, fields));
  /** Have a scene take over from the one before in some way, and show that. Null is a cut. */
  beginWith = (id: string, how: How | null) => {
    const scene = this.live.scenes.find((s) => s.id === id);
    if (!scene) return;
    const was = beginsOf(scene);
    const seconds = was?.seconds ?? 0.5;
    // A circle that is there already opens where it did.
    const now = was && was.with === how ? was : how ? { with: how, seconds } : undefined;
    this.setScene(id, { begins: now });
    this.goToScene(id);
    this.select([]);
    // Seeing it is how people choose.
    if (how)
      this.later(250, () => {
        const { scenes } = this.state.clip;
        const at = spans(scenes).find((span) => span.scene.id === id)?.start;
        if (at === undefined || this.state.playing || this.state.scene !== id) return;
        this.seek(0);
        this.play({
          until: Math.min(scene.seconds, seconds + 0.5),
          back: landed(this.tracksOf(id), scene.seconds),
        });
      });
  };
  /** Move a scene to `index` among the others. */
  moveScene = (id: string, index: number) => {
    const was = this.live.scenes.map((s) => s.id);
    const ids = was.filter((other) => other !== id);
    ids.splice(Math.min(Math.max(0, index), ids.length), 0, id);
    if (ids.join() !== was.join()) this.change((doc) => setOrder(doc, ids));
  };
  /** Make one scene of this one and the next. */
  mergeWithNext = (id: string) => {
    const index = this.live.scenes.findIndex((s) => s.id === id);
    let stays: string | null = null;
    const names = this.live.scenes.slice(index, index + 2).map((s) => `“${s.name}”`);
    this.change((doc, clip) => (stays = mergeScenes(doc, clip, index)));
    if (stays === null) {
      const drawn = this.live.scenes.slice(index, index + 2).every((s) => isDrawn(this.live, s.id));
      return this.say(
        drawn
          ? `${names.join(' and ')} both have a drawing, so they stay two scenes. Ask the AI to make one of them.`
          : `${names.join(' and ')} are longer together than a scene can be.`,
      );
    }
    this.goToScene(stays);
    this.say(`${names.join(' and ')} are one scene now.`);
  };
  /** Set what is said, by scene, in one step. */
  setNarration = (words: Record<string, string>) =>
    this.change((doc, clip) => {
      const order = clip.scenes.map((s) => s.id);
      for (const [id, said] of Object.entries(words))
        if (order.includes(id)) setNarration(doc, id, said, order);
    });
  setClip = (fields: Record<string, unknown>) => this.change((doc) => setClip(doc, fields));
}
