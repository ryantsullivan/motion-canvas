// The review of a clip: its comments, the one that is being written, and the suggestions that wait.
// The editor owns it and says when the live clip changed; components read `getState` and call the
// methods.
import { asksAi } from '@canvas/design';
import { flat } from '../lines';
import type * as Y from 'yjs';
import type { Clip } from '../clip';
import type { Editor } from '../editor';
import { ms, parse } from '../json';
import { called } from '../names';
import { filesOf } from '../rows';
import * as studio from '../studio';
import { landed, moving } from '../timing';
import { bringIn, readPage, titleOf } from './fromPage';
import {
  clipWith,
  readSuggestions,
  retimed,
  saysOf,
  tracksOf,
  type Suggestion,
  type Worked,
  rowsOf,
  showsAt,
  takenOut,
} from './suggestions';
import {
  answer,
  begin,
  goesToClaude,
  placed,
  rangeOf,
  readThreads,
  removeThread,
  reword,
  setStatus,
  starts,
  takeBack,
  type Anchor,
  type Thread,
} from './threads';

/** Every suggestion at once, in place of the id of one. */
export const ALL = 'all';

export type About = 'moment' | 'scene' | 'clip';

/** A comment that is being written. */
export interface Draft {
  about: About;
  scene: string | null;
  from: number;
  to: number;
  elements: string[];
  /** Tells one from the next. */
  n: number;
}

export interface ReviewState {
  /** Whether the right side shows the review. */
  panel: boolean;
  threads: Thread[];
  /** The thread that is open. */
  open: string | null;
  draft: Draft | null;
  /** The thread that asks whether it is really to be deleted. */
  removing: string | null;
  /** The threads that Claude answered in and the person has not opened since. */
  unread: string[];
  /** Counts the times that the field for an answer is to have the keys. */
  answering: number;
  /** Whether what the person writes next goes to Claude. */
  toClaude: boolean;
  me: string;
  suggestions: Suggestion[];
  /** The clip with every suggestion that can be taken. */
  together: Clip | null;
  /** The suggestion that the person looks at, or all of them. */
  seen: string | null;
  /** Which of the two shows. */
  version: 'before' | 'after';
  /** Whether both show side by side. */
  beside: boolean;
  /** Suggestions are on their way into the clip, or away. */
  settling: boolean;
}

const KEPT = 'motion-canvas.to-claude';
const kept = (name: string) => {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
};
const usually = () => kept(KEPT) !== 'false';

/** Words that are typed and not sent, by where they are typed. */
class Typed extends Map<string, string> {
  constructor(private readonly changed: (where: string) => void) {
    super();
  }
  override set(where: string, words: string) {
    super.set(where, words);
    this.changed(where);
    return this;
  }
  override delete(where: string) {
    const had = super.delete(where);
    if (had) this.changed(where);
    return had;
  }
}

/** What a new comment is about, with the code of its scene from when that was picked. */
interface Aimed {
  draft: Draft;
  code?: string;
  toClaude: boolean;
}

/** What this browser keeps of one of them until the clip is opened again. */
interface Unsent {
  words: string;
  about?: Aimed;
}

export class Review {
  private state: ReviewState = {
    panel: false,
    threads: [],
    open: null,
    draft: null,
    removing: null,
    unread: [],
    answering: 0,
    toClaude: usually(),
    me: '',
    suggestions: [],
    together: null,
    seen: null,
    version: 'after',
    beside: false,
    settling: false,
  };
  private listeners = new Set<() => void>();
  /** What the person chose last, which a question for Claude does not change. */
  private usual = usually();
  private drafts = 0;
  private opened = false;
  private asked = 0;
  /** What is typed and not sent, by thread, with `draft` for a new one and `brief` for a clip that is still empty. */
  readonly typed: Map<string, string> = new Typed((where) => this.remember(where));
  /** What the new comment is about, also while a thread is open in its place. */
  private aimed: Aimed | null = null;
  /** The browser keeps nothing, so words are gone with the page. */
  private keepsNothing = false;

  constructor(private readonly editor: Editor) {}

  private place = (where: string) => `motion-canvas.unsent:${this.editor.path}:${where}`;
  /**
   * Keep what is typed and not sent for when the clip is opened again. Each has a place of its own, so that
   * a clip that is open twice does not lose what is typed in the other window.
   */
  private remember(where: string) {
    if (where === 'edit') return;
    const words = this.typed.get(where) ?? '';
    const mine = words.trim() && !(where === 'draft' && words.trim() === this.filled);
    const unsent: Unsent = { words, about: (where === 'draft' && this.aimed) || undefined };
    try {
      if (mine) localStorage.setItem(this.place(where), JSON.stringify(unsent));
      else localStorage.removeItem(this.place(where));
    } catch {
      this.keepsNothing = true;
    }
  }
  /** Go on with what was typed and not sent when the clip was last open here. */
  private resume() {
    const was = (where: string) => parse<Unsent | null>(kept(this.place(where)), null);
    const threads = this.state.threads.filter(({ id }) => {
      const words = was(id)?.words;
      if (words) this.typed.set(id, words);
      return words;
    });
    const brief = was('brief')?.words;
    if (brief) this.typed.set('brief', brief);
    const { words, about } = was('draft') ?? {};
    if (!words || !about) return threads[0] && this.read(threads[0].id);
    const { scenes, code } = this.editor.live;
    const { scene, elements } = about.draft;
    const now = scene === null ? undefined : code[scene];
    // Without an id in the code, an element is called by its place there, where another can be by now.
    const same = (id: string) => now === about.code || now?.includes(`data-dc-id="${id}"`);
    const draft: Draft = scenes.some((s) => s.id === scene)
      ? { ...about.draft, elements: elements.filter(same) }
      : { ...about.draft, about: 'clip', scene: null, elements: [] };
    this.set({ draft: { ...draft, n: ++this.drafts }, toClaude: about.toClaude });
    this.typed.set('draft', words);
    this.show(true);
  }

  /** Whether words are typed that go with the page. */
  get unsent() {
    return [...this.typed].some(
      ([where, words]) => words.trim() && (where === 'edit' || this.keepsNothing),
    );
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;
  private codeOf = (scene: string | null) =>
    scene === null ? undefined : this.editor.live.code[scene];
  private set(patch: Partial<ReviewState>) {
    this.state = { ...this.state, ...patch };
    const { draft, toClaude } = this.state;
    if (draft) {
      // The code from when it was begun is what its elements were picked in.
      const code = draft.n === this.aimed?.draft.n ? this.aimed.code : this.codeOf(draft.scene);
      const about = { draft, code, toClaude };
      const news = JSON.stringify(about) !== JSON.stringify(this.aimed);
      this.aimed = about;
      if (news && this.typed.has('draft')) this.remember('draft');
    }
    this.listeners.forEach((fn) => fn());
  }

  /** Take in what the live clip has now. */
  refresh(doc: Y.Doc) {
    const { state } = this;
    const suggestions = readSuggestions(doc, state.suggestions);
    const { live } = this.editor;
    const threads = readThreads(doc).map((t) => ({ ...t, anchor: placed(live, t.anchor) }));
    const here = new Set(threads.map((t) => t.id));
    for (const { id } of state.threads) if (!here.has(id)) this.typed.delete(id);
    const said = new Set(state.threads.flatMap((t) => t.comments.map((c) => c.id)));
    const last = (t: Thread) => t.comments.at(-1)!;
    const answers = threads.filter(
      (t) => this.opened && last(t).author.kind === 'claude' && !said.has(last(t).id),
    );
    // One that comes back with undo is no news.
    const fresh = suggestions.filter((s) => this.opened && !this.met.has(s.id));
    for (const { id } of suggestions) this.met.add(id);
    const first = !this.opened;
    this.opened = true;
    // Undo brings one back that was settled.
    const back = suggestions.find(
      (s) => this.settled.has(s.id) && !state.suggestions.some(({ id }) => id === s.id),
    );
    for (const { id } of state.suggestions)
      if (!suggestions.some((s) => s.id === id)) this.settled.add(id);
    const { open, seen } = state;
    const reads = state.panel ? open : null;
    const there = seen === ALL ? suggestions.length > 0 : suggestions.some((s) => s.id === seen);
    this.set({
      threads,
      suggestions,
      open: open && here.has(open) ? open : null,
      unread: [...new Set([...state.unread, ...answers.map((t) => t.id)])].filter(
        (id) => here.has(id) && id !== reads,
      ),
      seen: there ? seen : null,
    });
    const [one] = answers.filter((t) => t.id !== reads);
    if (one) this.editor.say(`The AI answered: ${last(one).body}`);
    else if (fresh.length)
      this.editor.say(
        fresh.length === 1
          ? `The AI suggests a change. ${fresh[0]!.reason}`.trim()
          : `The AI suggests ${fresh.length} changes.`,
      );
    // Someone who goes through them sees the one that the undo was of.
    if (
      back &&
      performance.now() < this.stepping &&
      this.state.seen !== null &&
      this.state.seen !== ALL
    )
      this.look(back.id);
    this.workOut(doc);
    if (first) this.resume();
  }

  /** Ask the engine what each suggestion makes of the clip as it is now. */
  private workOut(doc: Y.Doc) {
    const turn = ++this.asked;
    if (!this.state.suggestions.length) {
      if (this.state.together) {
        this.set({ together: null });
        // What was held back while one covered the clip goes on.
        this.editor.redraw();
      }
      return;
    }
    // The engine has to have the change first.
    this.editor.later(120, () => {
      if (turn !== this.asked) return;
      studio.suggested(this.editor.path).then(
        ({ each, all }) => {
          if (turn !== this.asked) return;
          const live = this.editor.live;
          const suggestions = this.state.suggestions.map((s) => {
            const worked: Worked | undefined = each[s.id];
            if (!worked) return s;
            const { scenes, problem, set, words = [], ids = {} } = worked;
            return {
              ...s,
              scenes,
              problem,
              words,
              ids,
              after: set ? clipWith(doc, set, live) : null,
              base: set ? live : null,
            };
          });
          this.set({ suggestions, together: clipWith(doc, all, live) });
          this.editor.redraw();
        },
        // It is asked again with the next change, or when the connection is back.
        () => {},
      );
    });
  }

  /** The clip as it shows: with the suggestion the person looks at, or as it is. */
  over(live: Clip): Clip {
    const { seen, version, together, suggestions } = this.state;
    if (seen === null || version === 'before') return live;
    return (seen === ALL ? together : suggestions.find((s) => s.id === seen)?.after) ?? live;
  }
  /** Whether what shows is not the clip itself, which cannot be changed then. */
  get covers() {
    return this.over(this.editor.live) !== this.editor.live;
  }

  // The panel

  /** Show the review on the right, or what was there before. */
  show = (panel = !this.state.panel) => {
    const { open, draft, unread } = this.state;
    // What Claude answered meanwhile is what the person comes for.
    if (panel && !open && !draft && unread[0]) return this.read(unread[0]);
    this.set(panel ? { panel } : { panel, open: null, removing: null });
    // The panel is beside the scenes, and not in the other views.
    if (panel) this.editor.view('scenes');
    if (panel) void this.know();
  };

  thread = (id: string | null) => this.state.threads.find((t) => t.id === id);

  /** Open a thread and go to what it is about. */
  read = (id: string) => {
    const thread = this.thread(id);
    if (!thread) return;
    this.typed.delete('edit');
    this.set({
      open: id,
      draft: null,
      removing: null,
      toClaude: this.usual,
      unread: this.state.unread.filter((other) => other !== id),
    });
    this.show(true);
    this.goTo(thread);
  };
  /** Open a thread to answer in it. */
  answer = (id: string) => {
    this.read(id);
    this.set({ answering: this.state.answering + 1 });
  };
  goTo({ anchor }: Thread) {
    const { live } = this.editor;
    if (!live.scenes.some((s) => s.id === anchor.scene)) return;
    this.editor.goToScene(anchor.scene!, rangeOf(live, anchor)?.[0]);
  }
  fold = () => this.set({ open: null });

  // Comments

  /**
   * Write a comment on what is picked, at the playhead, or on a stretch of the scene. `ask` when it is a
   * question for Claude.
   */
  write = (ask = false, stretch?: [number, number]) => this.start(ask, stretch);
  private filled = '';
  /** Every suggestion that was here since the clip was opened. */
  private met = new Set<string>();
  /** Until when what comes back does so by the undo that was asked for on this page. */
  stepping = 0;
  /** Those that were taken, turned down or withdrawn. */
  private settled = new Set<string>();
  /** Begin a request to Claude with words to go on from, about the scene in sight when nothing else is said. */
  ask = (words: string, about?: 'clip') => {
    const kept = this.typed.get('draft')?.trim();
    // Words that were filled in for another scene are not the person's.
    if (!kept || kept === this.filled) this.typed.set('draft', words);
    this.filled = words.trim();
    this.start(true);
    this.aim({ about: about ?? (this.editor.getState().scene === null ? 'clip' : 'scene') });
  };
  private start(ask: boolean, stretch?: [number, number]) {
    const { live, time, resting } = this.editor;
    const { scene, elements, clip } = this.editor.getState();
    if (scene !== null && !live.scenes.some((s) => s.id === scene))
      return this.editor.say('This scene is only suggested. Accept it to comment on it.');
    const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
    const moves = elements.flatMap((id) => {
      const range = moving(this.editor.trackOf(id));
      return range && range[1] > range[0] ? [range] : [];
    });
    const [first, last] = [
      Math.min(...moves.map(([from]) => from)),
      Math.max(...moves.map(([, to]) => to)),
    ];
    const at = Math.min(time, Math.max(0, length - 1));
    const [from, to] =
      stretch ??
      (moves.length && !resting && time >= first && time <= last
        ? [first, last]
        : [at, Math.min(length, at + 1)]);
    this.set({
      open: null,
      draft: {
        // A scene that was only picked is meant as a whole.
        about: scene === null ? 'clip' : resting && !stretch ? 'scene' : 'moment',
        scene,
        from: ms(Math.max(0, from)),
        to: ms(Math.min(length, to)),
        elements,
        n: ++this.drafts,
      },
      toClaude: ask || this.usual,
    });
    this.show(true);
  }
  /** Change what the comment that is written is about. */
  aim = (patch: Partial<Draft>) => {
    const { draft } = this.state;
    if (draft) this.set({ draft: { ...draft, ...patch } });
  };
  drop = () => {
    this.typed.delete('draft');
    this.set({ draft: null, toClaude: this.usual });
    // An empty panel is of no use to anyone.
    if (!this.state.threads.length && !this.state.suggestions.length) this.show(false);
  };

  setToClaude = (toClaude: boolean) => {
    this.usual = toClaude;
    this.set({ toClaude });
    try {
      localStorage.setItem(KEPT, String(toClaude));
    } catch {
      // It still holds until the page closes.
    }
  };

  /** What the person is called. */
  private async know(): Promise<string> {
    if (!this.state.me) {
      const { name } = await studio.me().catch(() => ({ name: '' }));
      if (name) this.set({ me: name });
    }
    return this.state.me || 'Someone';
  }
  private async words(body: string) {
    const { toClaude } = this.state;
    return { author: { kind: 'person' as const, name: await this.know() }, body, toClaude };
  }

  post = async (body: string) => {
    const { draft } = this.state;
    if (!draft) return;
    const { about, scene, from, to } = draft;
    const said = this.words(body);
    this.typed.delete('draft');
    this.set({ draft: null, toClaude: this.usual });
    const words = await said;
    const anchor: Anchor = {};
    if (about !== 'clip' && scene !== null) {
      anchor.scene = scene;
      if (about === 'moment') Object.assign(anchor, { from, to });
      const quote = this.editor.elementOf(draft.elements[0] ?? '', scene)?.texts;
      const elements = await this.editor.pin(scene, draft.elements);
      if (elements.length) {
        anchor.elements = elements;
        const movedAt = starts(tracksOf(this.editor.live, scene)[elements[0]!]);
        if (movedAt !== undefined && about === 'moment') anchor.movedAt = movedAt;
      }
      // Also when the element is only in a suggestion.
      if (quote?.length) anchor.quote = flat(quote.join(' ')).slice(0, 300);
    }
    let id = '';
    await this.editor.write((doc) => (id = begin(doc, anchor, words)));
    if (!this.state.draft) this.set({ open: id });
    if (words.toClaude || asksAi(body)) await this.saySent(id);
    else this.editor.say('Comment added.');
  };

  /** Send Claude a request about the whole clip that is written already. */
  send = async (body: string) => {
    const words = { ...(await this.words(body)), toClaude: true };
    let id = '';
    await this.editor.write((doc) => (id = begin(doc, {}, words)));
    // Not over a comment that is being written.
    if (!this.state.draft) this.set({ open: id });
    this.show(true);
    await this.saySent(id);
  };

  /** Say that a question is on its way, or that it is kept when no Claude is there to get it. */
  private async saySent(id: string) {
    const { path } = this.editor;
    // The engine knows of it a moment after it is written.
    const standing = async () => {
      for (const wait of [150, 400, 800]) {
        await new Promise((done) => setTimeout(done, wait));
        const found = await studio.questions(path).catch(() => null);
        if (found?.questions[id]) return found.questions[id];
      }
      return null;
    };
    // What Claude does in the clip shows that it is there.
    const away = !this.editor.getState().claude && (await standing()) === 'away';
    this.editor.say(away ? 'Kept for the AI, which is not listening now.' : 'Sent to the AI.');
  }

  /** The title of a page from a clip that was called something else, once the person was told. */
  private otherTitle: string | null = null;
  /** Bring in what people said in an exported web page. */
  fromPage = async (file: File) => {
    const page = readPage(await file.text().catch(() => ''));
    if (!page) return this.editor.say('That file is not a web page exported from a clip.', true);
    const { clip } = this.editor.getState();
    if (
      !page.scenes.some((scene) => {
        // It can have been merged into another since.
        const now = placed(clip, { scene }).scene;
        return clip.scenes.some((s) => s.id === now);
      })
    )
      return this.editor.say('That web page is from another clip.', true);
    // Clips that began as the same one have the same scenes.
    if (page.title !== titleOf(clip) && this.otherTitle !== page.title) {
      this.otherTitle = page.title;
      const ask = `That web page is of “${page.title}”. Choose it again to bring its comments in here.`;
      return this.editor.say(ask, true);
    }
    if (!page.comments.length && !page.changes.length)
      return this.editor.say('Nobody has said or changed anything in that web page.');
    let begun: string[] = [];
    await this.editor.write((doc) => (begun = bringIn(doc, this.editor.live, page)));
    this.show(true);
    const n = begun.length;
    this.editor.say(
      n
        ? `${n} ${n === 1 ? 'comment' : 'comments'} brought in.`
        : 'Those comments are here already.',
    );
  };

  reply = async (id: string, body: string) => {
    this.typed.delete(id);
    const words = await this.words(body);
    await this.editor.write((doc) => {
      const thread = readThreads(doc).find((t) => t.id === id);
      if (!thread) return this.editor.say('This thread was deleted, so the reply has no place.');
      answer(doc, thread, words);
      const asks = words.toClaude || asksAi(body) || goesToClaude(thread);
      if (asks) void this.saySent(id);
      else this.editor.say('Reply added.');
    });
  };

  settle = (id: string, status: 'open' | 'resolved') => {
    if (status === 'resolved' && this.state.open === id) this.fold();
    void this.editor.write((doc) => setStatus(doc, id, status));
    this.editor.say(status === 'resolved' ? 'Resolved.' : 'Open again.');
  };
  reword = (thread: string, comment: string, body: string) => {
    this.typed.delete('edit');
    void this.editor.write((doc) => reword(doc, thread, comment, body));
  };
  takeBack = (thread: string, comment: string) =>
    void this.editor.write((doc) => takeBack(doc, thread, comment));
  /** Ask whether a thread is to be deleted, since there is no way back from that. */
  doubt = (id: string | null) => {
    if (id !== null && this.state.open !== id) this.read(id);
    this.set({ removing: id });
  };
  remove = (id: string) => {
    this.set({ removing: null });
    this.typed.delete(id);
    void this.editor.write((doc) => removeThread(doc, id));
    this.editor.say('Thread deleted.');
  };

  /** What a thread is on, in words, and whether that is still there. */
  placeOf(anchor: Anchor): { name: string; gone: boolean } {
    const { live } = this.editor;
    if (anchor.scene === undefined) return { name: 'The whole clip', gone: false };
    const scene = live.scenes.find((s) => s.id === anchor.scene);
    if (!scene) return { name: 'A scene that is gone', gone: true };
    const elements = anchor.elements ?? [];
    const known = this.editor.getState().compiled[scene.id]?.elements;
    const gone = !!known && elements.length > 0 && !elements.some((id) => this.has(scene.id, id));
    const [main] = elements;
    const more = elements.length > 1 ? ` and ${elements.length - 1} more` : '';
    return {
      name:
        main === undefined ? scene.name : `${this.nameOf(scene.id, main)}${more}, ${scene.name}`,
      gone,
    };
  }
  private has = (scene: string, id: string) =>
    !!this.editor.elementOf(id, scene) || !!tracksOf(this.editor.live, scene)[id];
  nameOf = (scene: string, id: string) => called(this.editor.elementOf(id, scene), id);

  // Suggestions

  says = (suggestion: Suggestion, written = true, drawn = true) =>
    saysOf(suggestion, this.nameOf, written, drawn);
  /** The scene that the suggestion in sight takes out. */
  goes = () => {
    const one = this.state.suggestions.find((s) => s.id === this.state.seen);
    // Of a scene that it changes, that is what there is to compare.
    if (!one || one.scenes.includes(this.editor.getState().scene ?? '')) return null;
    return takenOut(one) ?? null;
  };

  /** Look at a suggestion, or at all of them, or at the clip as it is again. */
  look = (seen: string | null, version: 'before' | 'after' = 'after') => {
    const other = seen !== this.state.seen;
    // Before and after can be changed while they play.
    if (other) this.editor.pause();
    if (other) this.put = null;
    if (seen !== null) this.editor.view('scenes');
    // Before alone is not side by side, and After alone comes after it.
    const beside = seen !== null && version === 'after' && this.state.beside;
    this.set({ seen, version, beside });
    this.editor.redraw();
    const suggestion = this.state.suggestions.find((s) => s.id === seen);
    if (suggestion) this.toScene(suggestion);
    if (other && suggestion) void this.toChange(suggestion.id);
  };
  /** Go to a scene that it changes, unless one is in sight. */
  private toScene({ scenes }: Suggestion) {
    const { clip, scene } = this.editor.getState();
    const to = scenes.find((id) => clip.scenes.some((s) => s.id === id));
    if (to !== undefined && !scenes.includes(scene ?? '')) this.editor.goToScene(to);
  }
  /** Go to where before and after are not alike, when only the timing is another one. */
  private async toChange(id: string) {
    const now = () => this.state.suggestions.find((s) => s.id === id);
    const at = this.editor.time;
    const from = this.editor.getState().scene;
    // The engine may still be working out what it does.
    await this.until(() => !!now()?.after || this.state.seen !== id);
    const { scene: there, playing } = this.editor.getState();
    const suggestion = now();
    // Someone who went on meanwhile stays where they are.
    const left = this.state.seen !== id || this.editor.time !== at || there !== from || playing;
    if (left || !suggestion) return;
    this.toScene(suggestion);
    const { scene } = this.editor.getState();
    if (scene === null) return;
    const change = showsAt(suggestion, scene);
    const moment = change?.at ?? this.counted(suggestion, scene);
    if (moment !== undefined) this.editor.seek(moment);
    this.put = { scene, at: this.editor.time };
  }
  /** When the charts of a scene that get other numbers are there as a whole. */
  private counted(suggestion: Suggestion, scene: string): number | undefined {
    const files = rowsOf(suggestion).map((path) => path.slice(path.indexOf('/') + 1));
    const charts = this.editor
      .elementsOf(scene)
      .filter((element) => filesOf(element).some((name) => files.includes(name)));
    const all = tracksOf(this.editor.live, scene);
    const tracks = charts.flatMap(({ id }) => (all[id] ? [[id, all[id]] as const] : []));
    if (!tracks.length) return undefined;
    const length = this.editor.live.scenes.find((s) => s.id === scene)?.seconds ?? 0;
    // Its parts can come one after the other, and their numbers count up as they do.
    return landed(Object.fromEntries(tracks), length);
  }
  /** Where the suggestion that is seen was put, for Play to begin there and to come back to it. */
  private put: { scene: string; at: number } | null = null;
  /**
   * What playing shows while a suggestion of this scene is looked at: from when, and where it ends up.
   * Someone who went to a time of their own, or paused, goes on from there.
   */
  plays(scene: string, at: number, afresh: boolean): { from: number; back: number } | null {
    const suggestion = this.state.suggestions.find((s) => s.id === this.state.seen);
    if (!suggestion?.scenes.includes(scene)) return null;
    if (this.put?.scene !== scene) {
      this.put = { scene, at };
      if (!afresh) return { from: at, back: at };
    }
    const back = this.put.at;
    if (!afresh && at !== back) return { from: at, back };
    const change = showsAt(suggestion, scene);
    return { from: change ? Math.max(0, change.from - 0.3) : 0, back };
  }
  flip = (version = this.state.version === 'after' ? 'before' : 'after') => {
    if (this.state.seen !== null) this.look(this.state.seen, version as 'before' | 'after');
  };
  sideBySide = (beside = !this.state.beside) => {
    if (this.state.seen === null) return;
    this.set({ beside });
    if (beside) this.look(this.state.seen);
  };
  /** Go on to the next suggestion, or back to the one before. */
  go = (by: 1 | -1) => {
    const { suggestions, seen } = this.state;
    const at = suggestions.findIndex((s) => s.id === seen);
    const to = at < 0 ? (by > 0 ? 0 : -1) : (at + by + suggestions.length) % suggestions.length;
    const next = suggestions.at(to);
    if (next) this.look(next.id);
  };

  /** Take suggestions into the clip, or turn them down. */
  decide = async (accept: boolean, which: string = this.state.seen ?? ALL): Promise<string[]> => {
    const { suggestions, seen, settling } = this.state;
    const ids = which === ALL ? suggestions.map((s) => s.id) : [which];
    if (!ids.length || settling || !this.editor.connected) return [];
    const at = suggestions.findIndex((s) => s.id === which);
    // After the last one come those that were passed over.
    const following =
      which === seen
        ? (suggestions[at + 1] ?? suggestions.find((s) => s.id !== which))?.id
        : undefined;
    this.set({ settling: true });
    try {
      await this.editor.saved();
      const { done, left } = await studio.settle(this.editor.path, ids, accept);
      const [why] = Object.values(left);
      const many =
        done.length === 1
          ? ids.length > 1
            ? '1 change is'
            : 'The change is'
          : `${done.length} changes are`;
      const said = accept ? `${many} in the clip.` : `${many} rejected.`;
      const not = Object.keys(left).length;
      const others = not === 1 ? 'One is not.' : `${not} are not.`;
      if (why) this.editor.say(done.length ? `${said} ${others} ${why}` : why, true);
      else this.editor.say(said);
      // Someone who goes through them goes on to the next.
      if (following && done.includes(which)) this.look(following);
      else if (done.length && (which === seen || which === ALL)) this.look(null);
      return done;
    } catch (error) {
      this.editor.say(error instanceof Error ? error.message : String(error), true);
      return [];
    } finally {
      this.set({ settling: false });
    }
  };
  /** Until something is so, or for as long as it can take to come. */
  private until(so: () => boolean): Promise<boolean> {
    return new Promise((done) => {
      const end = (is: boolean) => {
        stop();
        clearTimeout(timer);
        done(is);
      };
      const stop = this.subscribe(() => so() && end(true));
      const timer = setTimeout(() => end(so()), 5000);
      if (so()) end(true);
    });
  }
  /** Take one in, and pick what it changed to go on from there. */
  adapt = async (id: string) => {
    const {
      scenes = [],
      words = [],
      after,
      ids = {},
    } = this.state.suggestions.find((s) => s.id === id) ?? {};
    const live = this.editor.live;
    if (!(await this.decide(true, id)).includes(id)) return;
    // The clip has it a moment after the engine says so.
    if (!(await this.until(() => !this.state.suggestions.some((s) => s.id === id)))) return;
    this.look(null);
    const [scene] = scenes;
    if (scene === undefined) return;
    this.editor.goToScene(scene);
    const now = after ? tracksOf(after, scene) : {};
    const by = (element: string) => ids[scene]?.[element] ?? element;
    const said = words.filter((word) => word.scene === scene).map((word) => by(word.element));
    const moved = after ? retimed(live, after, scene, ids[scene]).map(by) : [];
    const picked = [...new Set([...said, ...moved.filter((element) => now[element])])];
    if (picked.length) this.editor.select(picked);
    this.show(false);
  };
}
