// What the person does to the videos and photos of a scene.
import { holderOf } from './adding';
import {
  addScene,
  codeFile,
  freshId,
  freshSceneId,
  setCode,
  setScene,
  setTrack,
  type Track,
} from './clip';
import { importCaptions } from './captioning';
import type { Editor, State } from './editor';
import {
  boxAt,
  boxOf,
  type Place,
  closeGap,
  cutAt,
  elementCode,
  endOf,
  gapBefore,
  movePiece,
  oddShape,
  piecesOf,
  sceneCode,
  splitPieces,
  withoutPiece,
  type Piece,
} from './films';
import { ms } from './json';
import { words } from './names';
import { addSoundFile } from './soundActions';
import { isMusic } from './sounds';
import * as studio from './studio';
import { onFrame } from './timing';

/** What a person can choose when they add a file. */
const TAKES = 'video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm,image/*,.srt,.vtt';
/** How long a scene of a photo is. */
const PHOTO = 4;

/** A video of the scene in sight, and which of its pieces is meant. */
export interface Filmed {
  id: string;
  track: Track;
  pieces: readonly Piece[];
  /** The piece that is picked, or else the only one there is. */
  index: number | null;
  /** The piece that can be cut at the playhead. */
  cut: boolean;
}

/** The video that is picked, or the only one of the scene when nothing is. */
export function filmed(editor: Editor, state: State): Filmed | null {
  const { clip, scene, elements } = state;
  if (scene === null) return null;
  const tracks = (clip.timelines[scene]?.tracks ?? {}) as Record<string, Track>;
  const films = Object.keys(tracks).filter((id) => piecesOf(tracks[id]).length);
  const [id] = elements.length ? elements : films;
  if (id === undefined || !films.includes(id)) return null;
  if ((elements.length ? elements : films).length !== 1) return null;
  const pieces = piecesOf(tracks[id]);
  return {
    id,
    track: tracks[id]!,
    pieces,
    index: state.piece ?? (pieces.length === 1 ? 0 : null),
    cut: cutAt(pieces, editor.time) >= 0,
  };
}

const setPieces = (editor: Editor, { id, track }: Filmed, pieces: readonly Piece[]) =>
  editor.setTrack(id, { ...track, film: pieces });

export function split(editor: Editor) {
  const film = filmed(editor, editor.getState());
  if (!film) return;
  const at = cutAt(film.pieces, editor.time);
  const pieces = splitPieces(film.pieces, editor.time);
  if (!pieces) return editor.say('Move the playhead to where the video plays, to split it there.');
  void setPieces(editor, film, pieces);
  editor.select([film.id], at + 1);
}

export function removePiece(editor: Editor) {
  const film = filmed(editor, editor.getState());
  if (film?.index == null) return;
  // Without its last piece there is no video, so the element goes too.
  if (film.pieces.length < 2) {
    editor.select([film.id]);
    return editor.removeElements();
  }
  void setPieces(editor, film, withoutPiece(film.pieces, film.index));
  editor.select([film.id]);
}

export function changePiece(editor: Editor, how: (piece: Piece) => Piece) {
  const film = filmed(editor, editor.getState());
  if (film?.index == null) return;
  void setPieces(
    editor,
    film,
    film.pieces.map((piece, i) => (i === film.index ? how(piece) : piece)),
  );
}

/** Turn the sound of the piece that is meant on or off, or of all of them. */
export function mute(editor: Editor) {
  const film = filmed(editor, editor.getState());
  if (!film) return;
  const meant = film.pieces.filter((_, i) => film.index === null || i === film.index);
  const muted = meant.some((piece) => !piece.muted);
  void setPieces(
    editor,
    film,
    film.pieces.map((piece) => (meant.includes(piece) ? { ...piece, muted } : piece)),
  );
}

export function nudgePiece(editor: Editor, frames: number) {
  const state = editor.getState();
  const film = filmed(editor, state);
  const seconds = state.clip.scenes.find((s) => s.id === state.scene)?.seconds;
  if (film?.index == null || seconds === undefined) return;
  const { fps } = state.clip;
  const at = onFrame(film.pieces[film.index]!.at + frames / fps, fps);
  void setPieces(editor, film, movePiece(film.pieces, film.index, at, seconds));
}

export const gapOf = (film: Filmed | null) =>
  film?.index == null ? 0 : gapBefore(film.pieces, film.index);

export function follow(editor: Editor) {
  const film = filmed(editor, editor.getState());
  if (film?.index != null) void setPieces(editor, film, closeGap(film.pieces, film.index));
}

/** When the last piece of a video is over. */
export const lastsUntil = (film: Filmed | null) =>
  film ? ms(Math.max(...film.pieces.map(endOf))) : 0;

/** Make the scene end with its video. */
export function fitScene(editor: Editor) {
  const state = editor.getState();
  const until = lastsUntil(filmed(editor, state));
  if (until && state.scene !== null)
    editor.setScene(state.scene, { seconds: onFrame(until, state.clip.fps) });
}

// Bringing files in

/** Let the person choose files, and bring them in. */
export function choose(editor: Editor, where: 'here' | 'new') {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = TAKES;
  input.addEventListener('change', () => void bring(editor, [...(input.files ?? [])], where));
  input.click();
}

/** Where something was dropped, as parts of the frame's width and height. */
type Spot = { x: number; y: number };

/** Copy files into the clip and show them: in the scene in sight, or each in a new one. */
export async function bring(editor: Editor, files: File[], where: 'here' | 'new', at?: Spot) {
  if (!files.length) return;
  if (!editor.editable) return editor.say('The canvas has stopped. Try again when it is back.');
  editor.touch();
  const { scene } = editor.getState();
  // What went wrong with files before is about those alone.
  editor.hush();
  // Told together at the end, or the last one would take the place of the others.
  const problems: string[] = [];
  /** How many of them are in the scene already. */
  let put = 0;
  for (const file of files) {
    if (/\.(srt|vtt)$/i.test(file.name)) {
      await importCaptions(editor, file);
      continue;
    }
    editor.set({ bringing: file.name || 'the picture' });
    try {
      if (isSound(file)) {
        const instead = editor.getState().clip.audio.filter(isMusic).length === 1;
        const as = await addSoundFile(editor, file);
        editor.say(
          as === 'effect'
            ? 'It sounds at the playhead. To have it under the whole clip, choose “From a file” under Music.'
            : instead
              ? 'It takes the place of the music. Undo brings that back.'
              : 'It plays under the clip. If someone speaks in it, choose Speech on the right.',
        );
        continue;
      }
      const item = await studio.addMedia(editor.path, named(file));
      await editor.readMedia();
      if (item.problem) problems.push(item.problem);
      // The person can have gone on to another scene meanwhile.
      if (where === 'here' && scene !== null) {
        // Its code is read again first, so that each goes over the one before.
        if (put) await editor.caughtUp(scene);
        await showIn(editor, item, scene, at, put++);
      } else showInNew(editor, item);
    } catch (error) {
      if (files.length < 2) editor.failedTo(error);
      else {
        const why = error instanceof Error ? error.message : String(error);
        problems.push(why.includes(file.name) ? why : `${file.name}: ${why}`);
      }
    }
  }
  editor.set({ bringing: null });
  if (problems.length) editor.say(problems.join('\n'), true);
}

const isSound = ({ name, type }: File) =>
  type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(name);

/** What was copied from a page or a screen comes without a name of its own. */
const named = (file: File) =>
  file.name ? file : new File([file], `picture.${file.type.split('/')[1]?.split('+')[0] ?? 'png'}`);

const stem = (item: studio.Item) =>
  item.file
    .split('/')
    .at(-1)!
    .replace(/\.[^.]*$/, '');

const pieceOf = ({ file, seconds = 1 }: studio.Item, at = 0): Piece => ({
  src: file,
  at,
  out: ms(seconds),
});

/** How wide it is for its height, when that is known. */
const shapeOf = ({ width, height }: studio.Item) => (width && height ? width / height : undefined);

/** The scene's code and timing for a file that has a scene to itself. */
function alone(editor: Editor, item: studio.Item) {
  const { clip } = editor.getState();
  const shape = shapeOf(item);
  const film = item.kind === 'film';
  const id = freshId(stem(item), () => false, film ? 'video' : 'picture');
  const whole = shape === undefined || oddShape(shape, clip);
  const element = elementCode({ id, film, whole, local: 'photo' }, boxOf('whole', clip));
  const track: Track | null = film ? { film: [pieceOf(item)] } : null;
  // A frame at most, so that the last picture of the video is not cut off or left standing.
  const seconds = film ? Math.max(0.1, onFrame(item.seconds ?? PHOTO, clip.fps)) : PHOTO;
  return {
    id,
    track,
    seconds,
    code: sceneCode(element, film ? { film } : { film: false, src: item.file }, clip),
  };
}

export function showInNew(editor: Editor, item: studio.Item) {
  const state = editor.getState();
  const { scenes } = state.clip;
  const { id: element, track, seconds, code } = alone(editor, item);
  const name = words(stem(item)) || 'Video';
  const id = freshSceneId(name, scenes);
  const here = scenes.findIndex((s) => s.id === state.scene);
  editor.change((doc, clip) => {
    addScene(doc, clip, here < 0 ? scenes.length : here + 1, { id, name, seconds });
    setCode(doc, id, code);
    if (track) setTrack(doc, id, element, track);
  });
  editor.goToScene(id);
}

/** The box of the nth of several that come at once, each a little off the one before and still in the frame. */
function aside(box: Place, n: number, frame: { width: number; height: number }): Place {
  // At the edge they turn back, so that each has another place.
  const off = (at: number, room: number) => {
    if (room <= 0) return at;
    const to = (at + n * 40) % (2 * room);
    return Math.round(to <= room ? to : 2 * room - to);
  };
  if (!n) return box;
  return {
    ...box,
    x: off(box.x, frame.width - box.width),
    y: off(box.y, frame.height - box.height),
  };
}

async function showIn(editor: Editor, item: studio.Item, scene: string, spot?: Spot, n = 0) {
  const { clip, compiled } = editor.getState();
  if (!clip.scenes.some((s) => s.id === scene)) return showInNew(editor, item);
  const source = clip.code[scene];
  if (source === undefined) {
    const { id, track, seconds, code } = alone(editor, item);
    editor.change((doc) => {
      if (doc.getMap('files').has(codeFile(scene))) return;
      setCode(doc, scene, code);
      // A planned scene keeps its length for a photo, and what is said in it keeps its time.
      const was = clip.scenes.find((s) => s.id === scene)!.seconds;
      const said =
        clip.narration[scene] ||
        clip.audio.some((cue) => cue.scene === scene) ||
        Object.values(clip.captions).some((cues) => cues?.some((cue) => cue.scene === scene));
      if (track) setScene(doc, scene, { seconds: said ? Math.max(was, seconds) : seconds });
      if (track) setTrack(doc, scene, id, track);
    });
    await editor.caughtUp(scene);
    return editor.getState().scene === scene ? editor.select([id]) : undefined;
  }
  // It goes on top of everything, inside the one element that holds the scene.
  const elements = compiled[scene]?.elements ?? [];
  const root = holderOf(elements);
  if (!root) {
    showInNew(editor, item);
    return editor.say('This scene has no room for it, so it got a scene of its own.');
  }
  const tracks = clip.timelines[scene]?.tracks ?? {};
  const id = freshId(
    stem(item),
    (id) => id in tracks || elements.some((e) => e.id === id),
    item.kind === 'film' ? 'video' : 'picture',
  );
  let local = 'photo';
  for (let n = 2; new RegExp(`\\b${local}\\b`).test(source); n++) local = `photo${n}`;
  const film = item.kind === 'film';
  const shape = shapeOf(item);
  const middle = boxOf('middle', clip, shape);
  const jsx = elementCode(
    { id, film, whole: shape === undefined, local },
    aside(spot ? boxAt(middle, spot, clip) : middle, n, clip),
  );
  const inside = elements.filter((e) => e.parent === root.id && !e.repeated).length;
  const seconds = clip.scenes.find((s) => s.id === scene)!.seconds;
  // From the playhead on, or from the start when hardly any of it would be seen.
  const at = editor.getState().scene === scene && editor.time < seconds / 2 ? editor.time : 0;
  const edited = await editor.edit(
    scene,
    [
      film
        ? { op: 'import', from: '@motion', name: 'Film', local: 'Film' }
        : { op: 'import', from: `../${item.file}`, local },
      { op: 'insert', parent: root.id, index: inside, jsx },
    ],
    (doc) => {
      if (film) setTrack(doc, scene, id, { film: [pieceOf(item, at)] });
    },
  );
  if (edited && editor.getState().scene === scene) editor.pickMade([id], edited);
}
