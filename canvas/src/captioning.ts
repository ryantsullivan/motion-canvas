// What the person does to the captions of the scene in sight.
import { cuesOf, languageName, lastRoom, placeOf, retime, roomFor, type Caption } from './captions';
import { setCaptions } from './clip';
import type { Editor, State } from './editor';
import * as studio from './studio';

/** The captions of a scene in the language that shows. */
export const cuesIn = ({ clip, language }: State, scene: string | null): Caption[] =>
  scene === null ? [] : cuesOf(clip.captions[language] ?? [], scene);

/** Change the captions of one scene. */
export function changeCues(editor: Editor, scene: string, how: (cues: Caption[]) => Caption[]) {
  const { language } = editor.getState();
  editor.change((doc, { captions }) => {
    const all = captions[language];
    if (all === null)
      return editor.say(
        `The ${languageName(language)} captions cannot be read. Ask the AI in the chat to repair them.`,
        true,
      );
    const others = (all ?? []).filter((cue) => cue.scene !== scene);
    setCaptions(doc, language, [...others, ...how(cuesOf(all ?? [], scene))]);
  });
}

/** Where a caption is by now, or -1 with a word about it when it was changed meanwhile. */
function find(editor: Editor, cues: Caption[], was: Caption): number {
  const at = placeOf(cues, was);
  if (at < 0)
    editor.say('This caption was changed meanwhile, so what you did to it was left out.', true);
  return at;
}

/** Put a caption in place of `was`, wherever that is by now. What the person changes, they have looked at. */
function changeOne(
  editor: Editor,
  scene: string,
  was: Caption,
  how: (cues: Caption[], index: number) => Caption,
) {
  changeCues(editor, scene, (cues) => {
    const at = find(editor, cues, was);
    if (at < 0) return cues;
    const now = { ...how(cues, at), check: undefined };
    return cues.map((cue, i) => (i === at ? now : cue));
  });
}

export const changeCue = (editor: Editor, scene: string, was: Caption, fields: Partial<Caption>) =>
  changeOne(editor, scene, was, (cues, i) => ({ ...cues[i]!, ...fields }));

/** Set when a caption starts or ends, or move it, as far as those beside it leave room. */
export function timeCue(
  editor: Editor,
  scene: string,
  was: Caption,
  part: 'whole' | 'start' | 'end',
  to: number,
) {
  const length = editor.getState().clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
  changeOne(editor, scene, was, (cues, i) => retime(cues, i, part, to, length));
}

/**
 * Add an empty caption at the playhead, in the next room after it, or else in the last one before. Where
 * nobody has gone to a time yet, they follow each other from the start, unless it was asked for `here`.
 */
export function addCue(editor: Editor, scene: string, here = false) {
  const state = editor.getState();
  const length = state.clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
  const cues = cuesIn(state, scene);
  const chosen = state.scene === scene && (here || !editor.resting);
  const from = chosen ? editor.time : 0;
  const room = roomFor(cues, from, length) ?? lastRoom(cues, length);
  if (!room) return editor.say('The captions of this scene leave no room for one more.');
  const [at, until] = room;
  const index = cues.filter((cue) => cue.at < at).length;
  if (state.scene !== scene) editor.goToScene(scene, at);
  changeCues(editor, scene, (cues) => [...cues, { scene, at, until, text: '' }]);
  editor.seek(at);
  void editor.typeCue(index, true);
}

export function removeCue(editor: Editor, scene: string, cue: Caption) {
  editor.pickCue(null);
  changeCues(editor, scene, (cues) => {
    const at = find(editor, cues, cue);
    return cues.filter((_, i) => i !== at);
  });
}

/** The person has looked at what Claude wrote in a scene, or at one caption of it. */
export const looksRight = (editor: Editor, scene: string, only?: Caption) =>
  changeCues(editor, scene, (cues) => {
    const at = only && find(editor, cues, only);
    return cues.map((cue, i) =>
      at === undefined || i === at ? { ...cue, check: undefined } : cue,
    );
  });

/** What files are called that is a language too: the ending of a video, or a word. */
const WORDS = /^(avi|gif|m4a|m4v|mkv|mov|mp3|mp4|mpg|mxf|new|ogg|wav|wmv)$/i;
/** What captions are for, which can follow the language in the name of their file. */
const KIND = /\.(cc|forced|sdh)$/i;
const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

/** Whether a part of a file's name says a language, and is not just any word. */
function isLanguage(code: string): boolean {
  try {
    return !WORDS.test(code) && languages.of(code) !== undefined;
  } catch {
    return false;
  }
}

/** The language in the name of a file of captions, such as `launch.pt-BR.srt`. */
export function languageIn(file: string): string | undefined {
  const name = file.replace(/\.(srt|vtt)$/i, '').replace(KIND, '');
  const code = /\.([a-z]{2,3}(?:-[a-z\d]{2,8})*)$/i.exec(name)?.[1];
  return code !== undefined && isLanguage(code) ? code : undefined;
}

/** Take the captions of a file, which says no language, for the language that shows. */
export async function importCaptions(editor: Editor, file: File) {
  try {
    const { cues } = await studio.readCaptions(editor.path, file);
    const { language, clip } = editor.getState();
    const into = languageIn(file.name) ?? language;
    editor.change((doc) => setCaptions(doc, into, cues));
    editor.showCaptions({ language: into, captionsShow: true });
    const instead = clip.captions[into]?.length ? ' They take the place of those before.' : '';
    // One over the border of two scenes is kept as a part in each.
    const lines = cues.filter((cue, i) => !(i && cue.at === 0 && cues[i - 1]!.text === cue.text));
    const count = `${lines.length} caption${lines.length === 1 ? '' : 's'}`;
    editor.say(`${count} in ${languageName(into)}.${instead}`);
  } catch (error) {
    editor.failedTo(error);
  }
}

export function chooseCaptions(editor: Editor) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.srt,.vtt,text/vtt';
  input.addEventListener('change', () => {
    const [file] = input.files ?? [];
    if (file) void importCaptions(editor, file);
  });
  input.click();
}
