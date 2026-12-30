// Copy, cut, paste and duplicate: things on the scene, whole scenes, sounds and captions. What is copied
// carries itself, so it can go into another scene, another clip or another window.
import { flat } from './lines';
import { NO_CLIPBOARD, fromClipboard, packed, toClipboard, unpacked } from '@canvas/design';
import { addTo, addWhole, insertWords, plainScene } from './adding';
import { changeCues, cuesIn } from './captioning';
import { cuesOf, roomFor, type Caption } from './captions';
import type { Clip, Track } from './clip';
import type { Editor, State } from './editor';
import { piecesOf } from './films';
import { ms, parse } from './json';
import { moveBy, shiftBy } from './placing';
import { named, usedBy } from './rows';
import { atPlayhead, addSound, placeIn } from './soundActions';
import type { Cue } from './sounds';
import * as studio from './studio';
import type { Edit } from './studio';
import { lengthOf, spans } from './timing';

const CANVAS = 'motion-canvas';

/** How far a copy goes from what it is of, so that both can be seen. */
const ASIDE = 40;
/** How many colors of its own a clip can have. */
const MOST_COLORS = 48;
/** How many places a copy can go to, each a step further aside, before it begins again. */
const STEPS = 20;
/**
 * Where what was copied has been pasted: in which scene, how many steps aside, and as what. Null while it is on
 * its way. When all of that is gone, as after an undo, the place is free again.
 */
const pasted = new Map<string, string[] | null>();

interface From {
  /** The clip it is from. */
  path: string;
  /** The files of the clip that it shows. */
  files: string[];
  /** The colors of its own that the code names. */
  colors?: Record<string, string>;
  /** What tells each of those files from another one of the same name. */
  prints?: Record<string, string>;
  /** Tells one press of Copy or Cut from another. */
  stamp?: string;
  /** Whether it was taken out where it was. */
  cut?: boolean;
}
type Tracks = Record<string, Track>;
type Rows = Record<string, string>;
type Carried = From &
  (
    | {
        kind: 'elements';
        scene: string;
        source: string;
        ids: string[];
        tracks: Tracks;
        rows: Rows;
        /** Where they stand, when they all stand side by side there. */
        parent: string | null;
        /** The diagrams that they draw. */
        drawings: string[];
        /** What puts a copy a little aside, one step, two steps and so on. */
        aside: Edit[][];
      }
    | {
        kind: 'scene';
        name: string;
        seconds: number;
        fields: object;
        code?: string;
        tracks: Tracks;
        rows: Rows;
        drawings: string[];
        said?: string;
        captions: Record<string, Caption[]>;
        audio: Cue[];
      }
    | { kind: 'sound'; cue: Cue }
    | { kind: 'caption'; text: string; seconds: number }
  );

const only = (tracks: Tracks, some: (id: string) => boolean): Tracks =>
  Object.fromEntries(Object.entries(tracks).filter(([id]) => some(id)));
const filmsOf = (tracks: Tracks) =>
  Object.values(tracks).flatMap((track) => piecesOf(track).map(({ src }) => src));
/** The pictures and videos that some code and its timing show. */
function filesIn(source: string, tracks: Tracks): string[] {
  const pictures = [...source.matchAll(/from\s+['"]\.\.\/(media\/[^'"]+)['"]/g)].map((m) => m[1]!);
  return [...new Set([...pictures, ...filmsOf(tracks)])];
}
const diagramsOf = (elements: studio.Element[]) =>
  elements.flatMap(({ name, props: { of } }) =>
    name === 'Diagram' && of && 'value' in of && typeof of.value === 'string' ? [of.value] : [],
  );

/** The colors out of these that some code names. */
export const colorsIn = (code: string, colors: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(colors).filter(([name]) => new RegExp(`\\b${name}\\b`).test(code)),
  );
/** Those that this clip can take: it has no color of that name yet, nor has its kit. */
export function colorsLacking(
  { clip, kit }: { clip: Clip; kit: studio.Kit },
  colors: Record<string, string>,
) {
  const has = (name: string) =>
    name in clip.colors ||
    name in kit.names.color ||
    kit.names.chart.some((_, i) => name === `chart${i + 1}`);
  const room = Math.max(0, MOST_COLORS - Object.keys(clip.colors).length);
  return Object.fromEntries(
    Object.entries(colors)
      .filter(([name]) => !has(name))
      .slice(0, room),
  );
}

/** The same for the clip that is open, whose kit may still be on its way. When it cannot be read, nothing is pasted. */
async function colorsFor(editor: Editor, colors: Record<string, string>) {
  if (!Object.keys(colors).length) return {};
  const kit = editor.getState().kit ?? (await studio.kit(editor.path));
  return colorsLacking({ clip: editor.live, kit }, colors);
}

/** What tells a file of the clip from another of the same name, as far as the page knows it. */
function printOf({ media, mix }: State, file: string): string | undefined {
  const item = media.find((one) => one.file === file);
  if (item) return `${item.bytes}`;
  const recording = mix.recordings[file];
  return recording && `${recording.seconds} ${recording.peaks.join(' ')}`;
}
const withPrints = (state: State, what: Carried): Carried => ({
  ...what,
  prints: Object.fromEntries(
    [...what.files, ...('tracks' in what ? filmsOf(what.tracks) : [])].flatMap((file) => {
      const print = printOf(state, file);
      return print === undefined ? [] : [[file, print]];
    }),
  ),
});

/** What is picked, or else the scene in sight, with its words for other programs. */
export function picked(editor: Editor, state: State): { what: Carried; words: string } | null {
  const { clip, scene, elements, sound, cue } = state;
  const from = { path: editor.path, files: [] };
  const heard = clip.audio.find(({ id }) => id === sound);
  if (heard)
    return {
      what: { ...from, files: soundsOf([heard]), kind: 'sound', cue: heard },
      words: heard.preset ?? 'Sound',
    };
  const caption = cue === null ? undefined : cuesIn(state, scene)[cue];
  if (caption) {
    const { text, at, until } = caption;
    return { what: { ...from, kind: 'caption', text, seconds: ms(until - at) }, words: text };
  }
  const here = clip.scenes.find((s) => s.id === scene);
  if (!here) return null;
  const all = (clip.timelines[here.id]?.tracks ?? {}) as Tracks;
  const source = clip.code[here.id];
  if (!elements.length) {
    // What was merged into it stays with the one that it is of.
    const { id: _, merged: _merged, name, seconds, ...fields } = here;
    const rows = source === undefined ? {} : usedBy(source, clip);
    const audio = clip.audio.filter((cue) => cue.scene === here.id);
    const files = [...filesIn(source ?? '', all), ...soundsOf(audio)];
    const what = {
      ...{ ...from, files, kind: 'scene' as const, name, seconds, fields, code: source, audio },
      colors: colorsIn(
        [source, ...Object.values(rows), JSON.stringify(fields)].join('\n'),
        clip.colors,
      ),
      drawings: diagramsOf(editor.elementsOf(here.id)),
      said: clip.narration[here.id],
      captions: Object.fromEntries(
        Object.entries(clip.captions).map(([language, cues]) => [
          language,
          cuesOf(cues ?? [], here.id),
        ]),
      ),
    };
    return { what: { ...what, tracks: all, rows }, words: here.words ?? name };
  }
  if (source === undefined) return null;
  const known = editor.elementsOf(here.id);
  const parents = new Map(known.map((e) => [e.id, e.parent]));
  const within = (id: string, some: (id: string) => boolean) => {
    for (let at = parents.get(id); at !== undefined; at = parents.get(at))
      if (some(at)) return true;
    return false;
  };
  const picked = (id: string) => elements.includes(id);
  const mine = known.filter(({ id }) => picked(id) && !within(id, picked));
  if (!mine.length) return null;
  const inside = known.filter((e) => picked(e.id) || within(e.id, picked));
  // What a component of the scene draws may come along with it, and moves as it does here.
  const parts = known.filter((e) => e.component && !inside.includes(e));
  const tracks: Tracks = Object.fromEntries(
    [...inside, ...parts].flatMap(({ id }) => (all[id] ? [[id, all[id]]] : [])),
  );
  // A part of a video that is picked goes by itself.
  const piece = state.piece === null ? undefined : piecesOf(all[mine[0]!.id])[state.piece];
  if (piece) tracks[mine[0]!.id] = { ...tracks[mine[0]!.id], film: [piece] };
  const aside = Array.from({ length: STEPS }, (_, step) => {
    const by = { x: ASIDE * (step + 1), y: ASIDE * (step + 1) };
    return mine.flatMap((element) => {
      const drawn = state.drawn.find(({ id }) => id === element.id);
      // Right after it was picked the frame has not said yet how it is drawn.
      const moved = drawn ? moveBy(element, known, drawn, by) : shiftBy(element, known, by, false);
      return moved && 'edits' in moved ? moved.edits : [];
    });
  });
  const [first] = mine;
  const beside = mine.every((e) => e.direct && e.parent === first!.parent && !e.repeated);
  return {
    what: {
      ...from,
      kind: 'elements',
      files: [...new Set(filmsOf(only(tracks, (id) => inside.some((e) => e.id === id))))],
      drawings: diagramsOf(inside),
      // Which of them the elements use shows once they are taken out, as with the rows.
      colors: clip.colors,
      scene: here.id,
      source,
      ids: mine.map(({ id }) => id),
      tracks,
      rows: usedBy(source, clip),
      parent: beside ? (first!.parent ?? null) : null,
      aside,
    },
    words:
      inside
        .flatMap((e) => e.texts.map(flat))
        .join('\n')
        .trim() || 'Copied from a clip',
  };
}

/** The same for all that a scene is drawn with. */
const ownFiles = ({ rows, parts }: Pick<Clip, 'rows' | 'parts'>, came: Rows) =>
  ownRows({ ...rows, ...parts }, came);
/** Files that go into a clip which has others of the same name get another name, in the code too. */
export function ownRows(have: Rows, rows: Rows): { rows: Rows; names: Map<string, string> } {
  const names = new Map<string, string>();
  const out: Rows = {};
  for (const [path, text] of Object.entries(rows)) {
    if (have[path] === undefined || have[path] === text) {
      out[path] = text;
      continue;
    }
    const [, folder, stem, end] = /^(data\/|parts\/)(.*?)(\.[^.]*)?$/.exec(path)!;
    let n = 2;
    // Neither one of the clip nor another one of what is pasted.
    const free = (path: string) =>
      (have[path] ?? text) === text && (rows[path] ?? out[path]) === undefined;
    while (!free(`${folder}${stem}-${n}${end ?? ''}`)) n++;
    const name = `${stem}-${n}${end ?? ''}`;
    if (folder === 'parts/') names.set(`../parts/${stem}`, `../parts/${stem}-${n}`);
    else names.set(path.slice(folder!.length), name);
    out[`${folder}${name}`] = text;
  }
  return { rows: out, names };
}
/** All in one go, since the new name of one can be the old name of another. */
export const renamed = (code: string, names: Map<string, string>) =>
  code.replace(
    /(["'`])((?:\.\.\/data\/)?)([^"'`\n]+)\1/g,
    (whole, quote: string, at: string, was: string) =>
      names.has(was) ? `${quote}${at}${names.get(was)}${quote}` : whole,
  );
const soundsOf = (cues: Cue[]) => cues.flatMap(({ src }) => (src === undefined ? [] : [src]));

/** Whether this clip has a file of what is pasted, and not another one of its name. */
function isHere(editor: Editor, what: Carried, file: string): boolean {
  if (what.path === editor.path) return true;
  const state = editor.getState();
  const [mine, theirs] = [printOf(state, file), what.prints?.[file]];
  if (mine !== undefined && theirs !== undefined) return mine === theirs;
  return mine !== undefined || state.clip.audio.some(({ src }) => src === file);
}

/** Say what the clip does not have of what is pasted. True when there is nothing. */
function has(editor: Editor, what: Carried, files: string[], drawings: string[] = []): boolean {
  if (what.path === editor.path) return true;
  const { clip } = editor.getState();
  const lacks = files.filter((file) => !isHere(editor, what, file));
  const code = Object.values(clip.code).join('\n');
  lacks.push(...drawings.filter((name) => !(name in clip.drawings) && !code.includes(name)));
  if (!lacks.length) return true;
  const names = lacks.map((file) => file.split('/').at(-1)).join(', ');
  editor.say(`This clip does not have ${names}. Add the file here first, then paste again.`, true);
  return false;
}

/** Put something that was copied where the person is. */
async function place(editor: Editor, what: Carried) {
  const state = editor.getState();
  const { scene, clip } = state;
  const drawings = 'drawings' in what ? what.drawings : [];
  // A scene comes without the recordings that are not here, as its pictures are what counts.
  const silent =
    what.kind === 'scene' ? soundsOf(what.audio).filter((src) => !isHere(editor, what, src)) : [];
  const files = what.files.filter((file) => !silent.includes(file));
  if (!has(editor, what, files, drawings)) return;
  switch (what.kind) {
    case 'sound': {
      // It goes to the playhead, and by nothing else any more.
      const { id: _, element: _element, event: _event, ...cue } = what.cue;
      const here = atPlayhead(editor);
      if (cue.kind === 'music') return addSound(editor, cue, 'music');
      if (!here) return;
      // It follows one that is the same and begins there, or it would lie on it unseen.
      const alike = clip.audio.filter((c) => c.src === cue.src && c.preset === cue.preset);
      const places = alike.flatMap((c) => placeIn(editor, c) ?? []);
      const begins = spans(clip.scenes).find((span) => span.scene.id === here.scene)?.start ?? 0;
      let at = here.at ?? 0;
      for (;;) {
        const on = places.findIndex((p) => Math.abs(p.start - begins - at) < 0.02);
        if (on < 0) break;
        const [first] = places.splice(on, 1);
        at = ms(first!.start + first!.length - begins);
      }
      // After the end nobody would hear it.
      const late = begins + at >= lengthOf(clip.scenes) - 0.02;
      if (late) at = here.at ?? 0;
      addSound(editor, { ...cue, ...here, at: at || undefined }, cue.preset ?? cue.kind);
      if (late)
        editor.say(
          'It lies over the one before, as there is no room after that. Drag it elsewhere.',
        );
      return;
    }
    case 'caption': {
      if (scene === null) return;
      const length = clip.scenes.find((s) => s.id === scene)!.seconds;
      const room = roomFor(cuesIn(state, scene), editor.time, length, what.seconds);
      if (!room) return editor.say('There is no room for another caption here.');
      const [at, until] = room;
      const now = { scene, at, until, text: what.text };
      const index = cuesIn(state, scene).filter((cue) => cue.at < at).length;
      changeCues(editor, scene, (cues) => [...cues, now]);
      return editor.pickCue(index);
    }
    case 'scene': {
      const colors = await colorsFor(editor, what.colors ?? {});
      const { rows, names } = ownFiles(editor.live, what.rows);
      const code = what.code === undefined ? undefined : renamed(what.code, names);
      const audio = what.audio.filter(({ src }) => src === undefined || !silent.includes(src));
      await addWhole(editor, { ...what, code, rows, audio, colors });
      if (silent.length)
        editor.say(
          'The scene came without its recordings, which are files of the other clip. Add them here as sounds.',
          true,
        );
      return;
    }
    case 'elements': {
      editor.view('scenes');
      const into = scene ?? editor.addScene();
      const same = what.path === editor.path && what.scene === into;
      // The cut itself can still be on its way.
      if (what.cut) await editor.caughtUp(into);
      // It goes where it was, unless something of it is there: then beside that, and the next one beside both.
      const now = editor.live.code[into];
      const written = (id: string, code = '') => code.includes(`data-dc-id="${id}"`);
      const spot = (step: number) => `${what.stamp} ${editor.path} ${into} ${step}`;
      const taken = (step: number) => {
        const before = pasted.get(spot(step));
        // An id that is not written in the code says nothing about what is there now.
        const loose = what.ids.some((id) => !written(id, what.source));
        if (before === null || before?.some((id) => written(id, now) || loose)) return true;
        const first = same && step === 0;
        return (
          first &&
          (now === what.source || what.ids.some((id) => written(id, now)) || (loose && !what.cut))
        );
      };
      let step = 0;
      while (step <= STEPS && taken(step)) step++;
      if (step > STEPS) step = 1;
      const mine = spot(step);
      pasted.set(mine, null);
      const aside = step ? (what.aside[step - 1] ?? []) : [];
      // Under the names that they get here, so that a component which came before is known again.
      const { rows, names } = ownFiles(editor.live, what.rows);
      const bring = async () => {
        const copied = await studio.copy({
          scene: into,
          source: renamed(what.source, names),
          ids: what.ids,
          // A scene that is new gets its code with them, and that has imports of its own.
          into: now ?? plainScene(editor.live, []),
          aside,
        });
        const pictures = copied.imports.flatMap((one) =>
          one.op === 'import' && one.from.startsWith('../media/') ? [one.from.slice(3)] : [],
        );
        const came = (id: string) => copied.elements.some((e) => id in e.ids);
        if (!has(editor, what, [...pictures, ...filmsOf(only(what.tracks, came))])) return;
        const used = [
          ...copied.elements.map(({ jsx }) => jsx),
          ...copied.imports.map((one) => (one.op === 'declare' ? one.code : JSON.stringify(one))),
        ];
        const brings = named(used.join('\n'), rows);
        const code = [...used, ...Object.values(brings)].join('\n');
        const ids = Object.assign({}, ...copied.elements.map((e) => e.ids)) as Record<
          string,
          string
        >;
        const all = editor.elementsOf(into);
        const beside = same && what.parent !== null && all.some(({ id }) => id === what.parent);
        const last = all.filter((e) => e.parent === what.parent && e.direct).length;
        const added = await addTo(editor, into, {
          imports: copied.imports,
          // When what a loop draws has no place of its own to change, the group around it goes aside.
          jsx: copied.elements.map(({ jsx }) =>
            step && !aside.length
              ? jsx.replace(/^<g>/, `<g transform="translate(${ASIDE * step} ${ASIDE * step})">`)
              : jsx,
          ),
          ids: copied.elements.map((e) => ids[e.id] ?? null),
          rows: brings,
          colors: await colorsFor(editor, colorsIn(code, what.colors ?? {})),
          tracks: Object.fromEntries(
            Object.entries(what.tracks).flatMap(([id, track]) =>
              ids[id] ? [[ids[id], track]] : [],
            ),
          ),
          ...(beside ? { inside: { parent: what.parent!, index: last } } : {}),
        });
        if (added)
          pasted.set(
            mine,
            copied.elements.map((e) => ids[e.id] ?? e.id),
          );
      };
      await bring().finally(() => pasted.get(mine) === null && pasted.delete(mine));
    }
  }
}

const put = (editor: Editor, what: Carried) => {
  // What is done next, such as deleting it, is for the copy, unless something else is picked first.
  editor.pickedSince = false;
  editor.placing = Promise.all([editor.placing, place(editor, what).catch(editor.failedTo)]);
};

export const duplicate = async (editor: Editor) => {
  // It goes beside where the arrow keys have just put the first.
  await editor.nudges.settle();
  const own = picked(editor, editor.getState());
  if (own) put(editor, { ...own.what, stamp: newStamp() });
};

/** Take away what is picked, as cutting does. */
function takeAway(editor: Editor, what: Carried, remove: () => void) {
  if (what.kind === 'scene') {
    const { scene } = editor.getState();
    if (scene !== null) editor.removeScene(scene);
  } else remove();
}

const newStamp = () => `${performance.timeOrigin}-${performance.now()}`;

/** What a paste brings: something copied here, or the words of another program. */
function paste(editor: Editor, data: DataTransfer): boolean {
  if (!editor.editable) return false;
  const own = unpacked(CANVAS, data.getData('text/html'));
  const what = own === null ? null : parse<Carried | null>(own, null);
  if (what && typeof what === 'object' && Array.isArray(what.files)) {
    // One that an earlier version of the page copied knows only one step.
    if (what.kind === 'elements' && what.aside.length && !Array.isArray(what.aside[0]))
      what.aside = [what.aside as unknown as Edit[]];
    put(editor, what);
    return true;
  }
  if (data.files.length) return false;
  const words = data.getData('text/plain');
  if (!words.trim()) return false;
  void insertWords(editor, words).catch(editor.failedTo);
  return true;
}

/** Whether what the person just did to the scene is not all known here yet. */
function behind(editor: Editor): boolean {
  const { scene, compiled } = editor.getState();
  const read = scene === null ? undefined : compiled[scene];
  const source = scene === null ? undefined : editor.live.code[scene];
  return editor.nudges.underway || (!!read && !read.problem && read.source !== source);
}

/** What the keys of the clipboard do. `remove` deletes what is picked. */
export function carries(editor: Editor, remove: () => void) {
  const copy = (data: DataTransfer, cut = false) => {
    const own = picked(editor, editor.getState());
    if (!own) return null;
    Object.assign(own.what, { stamp: newStamp(), cut });
    data.setData(
      'text/html',
      packed(CANVAS, JSON.stringify(withPrints(editor.getState(), own.what)), own.words),
    );
    data.setData('text/plain', own.words);
    return own.what;
  };
  return {
    copy: (data: DataTransfer) => {
      if (!behind(editor)) return copy(data) !== null;
      // Where the arrow keys have put it is not in the clip yet, and the browser does not wait.
      void byMenu.copy(editor);
      return true;
    },
    cut: (data: DataTransfer) => {
      if (behind(editor)) {
        if (editor.editable) void byMenu.copy(editor, remove);
        return editor.editable;
      }
      const what = editor.editable && copy(data, true);
      if (what) takeAway(editor, what, remove);
      return !!what;
    },
    paste: (data: DataTransfer) => paste(editor, data),
  };
}

/** The same from a menu, which has to ask the browser. */
export const byMenu = {
  async copy(editor: Editor, cut?: () => void) {
    await editor.nudges.settle();
    const own = picked(editor, editor.getState());
    if (!own) return;
    Object.assign(own.what, { stamp: newStamp(), cut: !!cut });
    const html = packed(CANVAS, JSON.stringify(withPrints(editor.getState(), own.what)), own.words);
    if (!(await toClipboard(own.words, html))) return editor.say(NO_CLIPBOARD, true);
    if (cut) takeAway(editor, own.what, cut);
  },
  async paste(editor: Editor) {
    const data = await fromClipboard();
    if (!data) return editor.say(NO_CLIPBOARD, true);
    if (data.files.length)
      return dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }));
    if (!paste(editor, data)) editor.say('There is nothing to paste yet.');
  },
};
