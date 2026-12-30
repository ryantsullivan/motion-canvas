// What the person does to the sounds of the clip. Each is one step of undo.
import type { Editor } from './editor';
import { ms } from './json';
import { lengthOf, onFrame, spans } from './timing';
import * as studio from './studio';
import { replacedBy } from './takes';
import {
  addCues,
  freshCueId,
  isMusic,
  movedTo,
  placeOf,
  removeCues,
  setCue,
  type Cue,
  type Recording,
} from './sounds';

/** Where the playhead is, as a sound counts it. Nothing in a scene that is left out of the clip. */
export function atPlayhead(editor: Editor): Pick<Cue, 'scene' | 'at'> | null {
  const { clip, scene } = editor.getState();
  if (scene === null || !spans(clip.scenes).some((span) => span.scene.id === scene)) return null;
  return { scene, at: editor.time || undefined };
}

export const cueOf = (editor: Editor, id = editor.getState().sound) =>
  editor.getState().clip.audio.find((cue) => cue.id === id);

export const placeIn = (editor: Editor, cue: Cue) => {
  const { clip, mix } = editor.getState();
  return placeOf(cue, clip, mix);
};

/** Put a sound in the clip, and take away those that it takes the place of. */
export function addSound(
  editor: Editor,
  cue: Omit<Cue, 'id'>,
  name: string,
  gone: readonly string[] = [],
) {
  let id = '';
  editor.change((doc, clip) => {
    id = freshCueId(name, clip);
    if (gone.length) removeCues(doc, clip, [...gone]);
    // Fields without a value are not written.
    addCues(doc, clip, [JSON.parse(JSON.stringify({ id, ...cue })) as Cue]);
  });
  if (id) editor.pickSound(id);
}

/** Put this music under the clip. Where it has one piece, that makes way, and how loud it is stays. */
function giveMusic(editor: Editor, cue: Omit<Cue, 'id'>) {
  const [only, ...more] = editor.getState().clip.audio.filter(isMusic);
  if (!only || more.length) return addSound(editor, cue, 'music');
  editor.change((doc) => setCue(doc, only.id, { ...NOTHING, ...cue }));
  editor.pickSound(only.id);
}
/** What one piece has and the next does not take over. */
const NOTHING: Partial<Cue> = Object.fromEntries(
  ['preset', 'tempo', 'key', 'seed', 'src', 'in', 'out', 'seconds', 'duck', 'fadeOut', 'muted'].map(
    (name) => [name, undefined],
  ),
);

export function addMusic(editor: Editor, preset: string) {
  const [only, ...more] = editor.getState().clip.audio.filter(isMusic);
  // Another style of the same piece keeps how long it is and how it ends.
  if (only?.kind === 'music' && !more.length) {
    const fields = { preset, tempo: undefined, key: undefined, muted: undefined };
    editor.change((doc) => setCue(doc, only.id, fields));
    editor.pickSound(only.id);
  } else giveMusic(editor, { kind: 'music', preset });
  hearIt(editor);
}

/** Hearing music is how people choose it. */
function hearIt(editor: Editor) {
  if (!editor.getState().hearing) editor.toggleHearing();
  editor.play();
}

export function addEffect(editor: Editor, preset: string) {
  const here = atPlayhead(editor);
  if (here) addSound(editor, { kind: 'effect', preset, ...here }, preset);
}

/**
 * Keep a file with the clip and play it from the start of a scene, or of the clip. It counts as speech, which
 * the panel can change, and takes the place of the narration that it would be heard over.
 */
export async function addRecording(editor: Editor, file: File, where: Pick<Cue, 'scene'>) {
  const { src, recording, generated } = await studio.keepTake(editor.path, file.name, file);
  editor.addRecording(src, recording);
  const ai = generated ? { generated, out: recording.seconds } : {};
  const { clip } = editor.getState();
  const all = spans(clip.scenes);
  const start = all.find((span) => span.scene.id === where.scene)?.start ?? 0;
  const about = where.scene === undefined ? all.map(({ scene }) => scene.id) : [where.scene];
  const same = new Set(replacedBy(clip, about, about));
  const end = start + recording.seconds;
  const over = clip.audio.filter((cue) => {
    const place = cue.kind === 'narration' && !cue.muted && placeIn(editor, cue);
    if (!place) return false;
    const both = Math.min(end, place.start + place.length) - Math.max(start, place.start);
    // The end of a word that goes on into the next scene is no second voice.
    return both > Math.min(0.3, place.length / 2, recording.seconds / 2);
  });
  // One that goes on in other scenes stays, as when a scene is read into the microphone.
  const gone = over.filter(({ id }) => same.has(id)).map(({ id }) => id);
  addSound(editor, { kind: 'narration', src, ...where, ...ai }, 'recording', gone);
  const said = [
    ...(gone.length
      ? ['It took the place of the narration that was there. Undo brings that back.']
      : []),
    ...(gone.length < over.length
      ? ['Another narration plays at the same time. Mute or delete one of the two.']
      : []),
  ];
  if (said.length) editor.say(said.join(' '));
}

/** A shorter one is a bell or a door and no music, in seconds. */
const SHORT = 10;
/** A sound file that was dropped: a short one sounds at the playhead, and any other is the music. */
export async function addSoundFile(editor: Editor, file: File): Promise<'effect' | 'music'> {
  const here = atPlayhead(editor);
  const { src, recording } = await studio.keepTake(editor.path, file.name, file);
  editor.addRecording(src, recording);
  if (here && recording.seconds < SHORT) {
    addSound(editor, { kind: 'media', src, ...here }, 'sound');
    return 'effect';
  }
  underneath(editor, src, recording);
  return 'music';
}

/** Play a file under the whole clip, softer while someone speaks. */
export async function addMusicFile(editor: Editor, file: File) {
  const { src, recording } = await studio.keepTake(editor.path, file.name, file);
  editor.addRecording(src, recording);
  underneath(editor, src, recording);
}
function underneath(editor: Editor, src: string, recording: Recording) {
  const length = lengthOf(editor.getState().clip.scenes);
  // It ends with the clip, and fades out there.
  const seconds = length && recording.seconds > length ? { seconds: ms(length) } : {};
  giveMusic(editor, { kind: 'media', src, duck: 12, fadeOut: 2, ...seconds });
}

export function removeSound(editor: Editor, id = editor.getState().sound) {
  if (id !== null) editor.change((doc, clip) => removeCues(doc, clip, [id]));
}

/** Change fields of a sound. Undefined takes a field away. */
export const changeSound = (editor: Editor, id: string, fields: Partial<Cue>) =>
  editor.change((doc) => setCue(doc, id, fields));

/** Mute all of these, or have them all heard when they are muted already. */
export function toggleMute(editor: Editor, cues: Cue[]) {
  const muted = cues.every((cue) => cue.muted) ? undefined : true;
  editor.change((doc) => cues.forEach((cue) => setCue(doc, cue.id, { muted })));
}

export function nudgeSound(editor: Editor, frames: number) {
  const { clip } = editor.getState();
  const cue = cueOf(editor);
  const place = cue && placeIn(editor, cue);
  if (!place) return;
  const to = onFrame(place.start + frames / clip.fps, clip.fps);
  changeSound(editor, cue.id, movedTo(cue, place, to, clip));
}

/** Play the clip from where a sound starts. */
export function playSound(editor: Editor) {
  const cue = cueOf(editor);
  const place = cue && placeIn(editor, cue);
  if (!place) return;
  editor.goTo(Math.max(0, place.start));
  editor.play();
}
