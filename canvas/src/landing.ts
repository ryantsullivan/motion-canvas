// From a recording to a scene: the files go into the clip, and the scene shows the screen with the camera
// small in the corner, or either by itself.
import { addScene, codeFile, freshSceneId, setCode, setScene, setTrack } from './clip';
import type { Editor } from './editor';
import { boxOf, elementCode, oddShape, sceneCode, type Piece } from './films';
import { ms } from './json';
import type { Shot } from './recording';
import * as studio from './studio';
import { onFrame } from './timing';

/** What is in the clip already of a recording, so that trying again does not copy it twice. */
export interface Kept {
  screen?: studio.Item;
  camera?: studio.Item;
}

export interface Landed {
  scene: string;
  /** The file in which somebody speaks, when one can. */
  said: string | null;
}

const shapeOf = ({ width, height }: studio.Item) => (width && height ? width / height : 16 / 9);

/** The pieces of both files, so that they start at the same moment, and how long both go on. */
export function together(
  screen: { file: string; seconds: number } | undefined,
  camera: { file: string; seconds: number } | undefined,
  later: number,
): { screen?: Piece; camera?: Piece; seconds: number } {
  // What began first starts a little into its file.
  const [a, b] = screen && camera ? [Math.max(0, later), Math.max(0, -later)] : [0, 0];
  const lengths = [
    ...(screen ? [screen.seconds - a] : []),
    ...(camera ? [camera.seconds - b] : []),
  ];
  const seconds = ms(Math.max(0.1, Math.min(...lengths)));
  const piece = (src: string, from: number): Piece => ({
    src,
    at: 0,
    ...(ms(from) > 0 ? { in: ms(from) } : {}),
    out: ms(from + seconds),
  });
  return {
    ...(screen ? { screen: piece(screen.file, a) } : {}),
    ...(camera ? { camera: piece(camera.file, b) } : {}),
    seconds,
  };
}

/** Copy a recording into the clip and show it: in the scene in sight when that has nothing yet, or in a new one. */
export async function land(editor: Editor, shot: Shot, kept: Kept): Promise<Landed> {
  if (shot.screen) kept.screen ??= await studio.addMedia(editor.path, shot.screen);
  if (shot.camera) kept.camera ??= await studio.addMedia(editor.path, shot.camera);
  const { screen, camera } = kept;
  await editor.readMedia();
  const problem = screen?.problem ?? camera?.problem;
  if (problem) editor.say(problem, true);

  // What follows says which scene it is in, so it cannot be put off.
  await editor.ready();
  const { clip, scene: here } = editor.getState();
  const lasts = (item: studio.Item) => ({ file: item.file, seconds: item.seconds ?? shot.seconds });
  const pieces = together(screen && lasts(screen), camera && lasts(camera), shot.later);
  const film = (id: string, item: studio.Item, box: ReturnType<typeof boxOf>, whole: boolean) =>
    elementCode({ id, film: true, whole, local: 'photo' }, box);
  const both = screen && camera;
  // A tall frame has room for one above the other.
  const tall = clip.height > clip.width;
  const elements = [
    ...(screen
      ? [
          film(
            'screen',
            screen,
            boxOf(both && tall ? 'top' : 'whole', clip),
            // Words at its sides are not to be cut off.
            tall || oddShape(shapeOf(screen), clip) || shapeOf(screen) !== clip.width / clip.height,
          ),
        ]
      : []),
    ...(camera
      ? [
          film(
            'camera',
            camera,
            both
              ? tall
                ? boxOf('bottom', clip)
                : boxOf('corner', clip, shapeOf(camera))
              : boxOf('whole', clip),
            false,
          ),
        ]
      : []),
  ];
  const code = sceneCode(elements.join('\n      '), { film: true }, clip);
  const seconds = Math.max(0.1, onFrame(pieces.seconds, clip.fps));
  const planned = clip.scenes.find((s) => s.id === here && clip.code[s.id] === undefined);
  const name = both ? 'Screen and camera' : screen ? 'Screen recording' : 'Camera recording';
  let id = planned?.id ?? freshSceneId(name, clip.scenes);
  editor.change((doc, now) => {
    const at = now.scenes.findIndex((s) => s.id === here);
    // Somebody may have drawn or removed it meanwhile, and then the recording gets a scene of its own.
    const free = planned && now.scenes[at] && !doc.getMap('files').has(codeFile(id));
    if (!free) id = freshSceneId(name, now.scenes);
    if (free) setScene(doc, id, { seconds });
    else addScene(doc, now, at < 0 ? now.scenes.length : at + 1, { id, name, seconds });
    setCode(doc, id, code);
    if (pieces.screen)
      setTrack(doc, id, 'screen', {
        film: [{ ...pieces.screen, ...(shot.screenSounds ? {} : { muted: true }) }],
      });
    if (pieces.camera)
      setTrack(doc, id, 'camera', {
        film: [{ ...pieces.camera, ...(shot.spoken ? {} : { muted: true }) }],
      });
  });
  editor.goToScene(id);
  const said = shot.spoken ? (camera ?? screen) : shot.screenSounds ? screen : undefined;
  return { scene: id, said: said?.file ?? null };
}
