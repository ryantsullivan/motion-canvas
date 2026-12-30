// Blurs what is behind the person in every picture of a camera. It runs in a worker, so it goes on at the
// same pace while the person is in another window, where a page's own clock stands nearly still. A small
// model finds the person (`canvas/person/`). No picture leaves the browser.

/** The size of the picture that the model looks at. */
const [W, H] = [256, 144];
/** Under the first a point is behind the person, over the second it is the person. */
const EDGE = [0.3, 0.7] as const;
/** How much of the picture before stays, so that the edge does not flicker. */
const STAYS = 0.35;

interface Finder {
  memory: WebAssembly.Memory;
  room(bytes: number): number;
  open(file: number, bytes: number): number;
  picture(finder: number): number;
  mask(finder: number): number;
}

export interface Begin {
  frames: ReadableStream<VideoFrame>;
  blurred: WritableStream<VideoFrame>;
  module: ArrayBuffer;
  model: ArrayBuffer;
}

const canvas = (width: number, height: number, read = false) => {
  const it = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: read });
  if (!it) throw new Error('This browser cannot draw in the background.');
  return it;
};

async function begin({ frames, blurred, module, model }: Begin) {
  const { instance } = await WebAssembly.instantiate(module);
  const finder = instance.exports as unknown as Finder;
  const file = finder.room(model.byteLength);
  new Uint8Array(finder.memory.buffer, file, model.byteLength).set(new Uint8Array(model));
  const it = finder.open(file, model.byteLength);
  if (!it) throw new Error('The model could not be read.');

  const small = canvas(W, H, true);
  const stencil = canvas(W, H);
  const edge = stencil.createImageData(W, H);
  const before = new Float32Array(W * H);
  let [person, soft, out] = [canvas(1, 1), canvas(1, 1), canvas(1, 1)];

  /** Which points are the person, as a stencil. */
  const find = (frame: VideoFrame) => {
    small.drawImage(frame, 0, 0, W, H);
    const { data } = small.getImageData(0, 0, W, H);
    // The memory can have grown since the last time, which makes an old view of it empty.
    const picture = new Float32Array(finder.memory.buffer, finder.picture(it), W * H * 3);
    for (let from = 0, to = 0; from < data.length; from += 4) {
      picture[to++] = data[from]! / 255;
      picture[to++] = data[from + 1]! / 255;
      picture[to++] = data[from + 2]! / 255;
    }
    const at = finder.mask(it);
    // Without an answer, nothing is shown rather than what is behind the person.
    if (!at) throw new Error('The person could not be found in the picture.');
    const mask = new Float32Array(finder.memory.buffer, at, W * H);
    for (let i = 0; i < mask.length; i++) {
      const sure = (before[i] = mask[i]! + (before[i]! - mask[i]!) * STAYS);
      const t = Math.min(1, Math.max(0, (sure - EDGE[0]) / (EDGE[1] - EDGE[0])));
      edge.data[i * 4 + 3] = t * t * (3 - 2 * t) * 255;
    }
    stencil.putImageData(edge, 0, 0);
  };

  const draw = (frame: VideoFrame) => {
    const { displayWidth: width, displayHeight: height } = frame;
    if (out.canvas.width !== width || out.canvas.height !== height) {
      person = canvas(width, height);
      out = canvas(width, height);
      // A blur of a small picture is a strong one of a large, and costs little.
      soft = canvas(Math.ceil(width / 8), Math.ceil(height / 8));
    }
    find(frame);
    const { width: w, height: h } = soft.canvas;
    soft.filter = `blur(${Math.max(2, w / 45)}px)`;
    // Drawn a little too large, since a blur fades out towards the sides.
    soft.drawImage(frame, -w * 0.04, -h * 0.04, w * 1.08, h * 1.08);
    out.drawImage(soft.canvas, 0, 0, width, height);
    person.globalCompositeOperation = 'copy';
    person.drawImage(stencil.canvas, 0, 0, width, height);
    person.globalCompositeOperation = 'source-in';
    person.drawImage(frame, 0, 0, width, height);
    out.drawImage(person.canvas, 0, 0);
    return new VideoFrame(out.canvas, {
      timestamp: frame.timestamp,
      duration: frame.duration ?? undefined,
    });
  };

  await frames
    .pipeThrough(
      new TransformStream<VideoFrame, VideoFrame>({
        transform(frame, to) {
          try {
            to.enqueue(draw(frame));
          } finally {
            frame.close();
          }
        },
      }),
    )
    .pipeTo(blurred);
}

onmessage = ({ data }: MessageEvent<Begin>) => {
  begin(data).then(
    () => postMessage({ over: true }),
    (error: unknown) => postMessage({ problem: String(error) }),
  );
};
