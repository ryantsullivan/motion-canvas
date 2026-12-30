// Frames of a video along its bar on the timeline, to find a moment by how it looks.
import { useEffect, useRef, useState } from 'react';
import { useEditor } from './hooks';

/** The height of a frame, in pixels: twice that of a bar. */
const HIGH = 36;
const MOST = 60;

interface Frames {
  seconds: number;
  all: ImageBitmap[];
}

const made = new WeakMap<Blob, Promise<Frames | null>>();

/** Frames at even steps through a video. */
async function framesOf(file: Blob): Promise<Frames | null> {
  const film = document.createElement('video');
  const url = URL.createObjectURL(file);
  const next = (event: string) =>
    new Promise<void>((done, fail) => {
      film.addEventListener(event, () => done(), { once: true });
      film.addEventListener('error', () => fail(new Error('This video does not play.')), {
        once: true,
      });
    });
  try {
    film.muted = true;
    film.preload = 'auto';
    const ready = next('loadeddata');
    film.src = url;
    await ready;
    const seconds = film.duration;
    if (!Number.isFinite(seconds) || !film.videoWidth) return null;
    const count = Math.min(MOST, Math.max(6, Math.ceil(seconds)));
    const all: ImageBitmap[] = [];
    for (let n = 0; n < count; n++) {
      const there = next('seeked');
      film.currentTime = ((n + 0.5) / count) * seconds;
      await there;
      const width = Math.max(1, Math.round((HIGH * film.videoWidth) / film.videoHeight));
      all.push(
        await createImageBitmap(film, {
          resizeWidth: width,
          resizeHeight: HIGH,
          resizeQuality: 'medium',
        }),
      );
    }
    return { seconds, all };
  } catch {
    return null;
  } finally {
    film.removeAttribute('src');
    film.load();
    URL.revokeObjectURL(url);
  }
}

export function Strip({ src, from, to }: { src: string; from: number; to: number }) {
  const [editor, { filmed }] = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frames, setFrames] = useState<Frames | null>(null);
  const [width, setWidth] = useState(0);
  const file = editor.films().find(([name]) => name === src)?.[1];
  useEffect(() => {
    if (!file) return;
    let on = true;
    const all = made.get(file) ?? framesOf(file);
    made.set(file, all);
    void all.then((all) => on && setFrames(all));
    return () => void (on = false);
  }, [file, filmed]);
  useEffect(() => {
    if (!canvas.current) return;
    const watch = new ResizeObserver(([entry]) =>
      setWidth(Math.min(4000, Math.round(entry!.contentRect.width))),
    );
    watch.observe(canvas.current);
    return () => watch.disconnect();
  }, [frames]);
  useEffect(() => {
    const pen = canvas.current?.getContext('2d');
    if (!pen || !frames || !width) return;
    const { all, seconds } = frames;
    canvas.current!.width = width * 2;
    canvas.current!.height = HIGH;
    const wide = all[0]!.width;
    for (let x = 0; x < width * 2; x += wide) {
      const time = from + ((x + wide / 2) / (width * 2)) * (to - from);
      const n = Math.min(all.length - 1, Math.max(0, Math.floor((time / seconds) * all.length)));
      pen.drawImage(all[n]!, x, 0);
    }
  }, [frames, width, from, to]);
  return frames ? <canvas ref={canvas} className="mc-reel" aria-hidden="true" /> : null;
}
