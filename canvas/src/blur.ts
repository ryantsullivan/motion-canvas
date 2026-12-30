// The camera with a blurred background, as a track like the camera's own.
import type { Begin } from './blur.worker';
import modelFile from './person/person.onnx?url';
import moduleFile from './person/person.wasm?url';

/** What Chrome and Edge have, and TypeScript does not know yet. */
interface Processor {
  readable: ReadableStream<VideoFrame>;
}
interface Generator extends MediaStreamTrack {
  writable: WritableStream<VideoFrame>;
}
const { MediaStreamTrackProcessor, MediaStreamTrackGenerator } = globalThis as unknown as {
  MediaStreamTrackProcessor?: new (of: { track: MediaStreamTrack }) => Processor;
  MediaStreamTrackGenerator?: new (of: { kind: 'video' }) => Generator;
};

/** Whether this browser can. The others give a page no picture of the camera while it is hidden. */
export const canBlur = !!MediaStreamTrackProcessor && !!MediaStreamTrackGenerator;

const load = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error('The canvas has stopped. Try again when it is back.');
  return response.arrayBuffer();
};

export interface Blurred {
  track: MediaStreamTrack;
  /** Ends the blur. The camera's own track stays. */
  stop: () => void;
}

/** Blur a camera. `onLost` is called when that stops working, which it says before it shows anything clear. */
export async function blur(camera: MediaStreamTrack, onLost: () => void): Promise<Blurred> {
  if (!MediaStreamTrackProcessor || !MediaStreamTrackGenerator)
    throw new Error('This browser cannot blur the background.');
  const [module, model] = await Promise.all([load(moduleFile), load(modelFile)]);
  const worker = new Worker(new URL('./blur.worker.ts', import.meta.url), { type: 'module' });
  // A copy, so that ending this one leaves the camera on.
  const copy = camera.clone();
  const { readable: frames } = new MediaStreamTrackProcessor({ track: copy });
  const track = new MediaStreamTrackGenerator({ kind: 'video' });
  const { writable: blurred } = track;
  let over = false;
  const stop = () => {
    over = true;
    copy.stop();
    track.stop();
    worker.terminate();
  };
  const lost = () => {
    if (over) return;
    stop();
    onLost();
  };
  worker.onmessage = lost;
  worker.onerror = lost;
  const begin: Begin = { frames, blurred, module, model };
  worker.postMessage(begin, [frames, blurred, module, model]);
  return { track, stop };
}
