// A recording of the screen, of the camera, or of both at once: what is recorded, and the files that come
// of it. Both have a file each, so that the camera can still be moved and trimmed by itself.
import { blur, type Blurred } from './blur';

/** The longest recording, in seconds. */
export const LONGEST = 5 * 60;

/** The kinds of file that browsers can record, the best first. */
const KINDS = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
];

/** Whether this browser can record at all. Only a page on this machine, or a secure one, can. */
export const canRecord = () =>
  !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
export const canShare = () => canRecord() && 'getDisplayMedia' in navigator.mediaDevices;

/** Why there is no camera, in the person's words. */
export function noCamera(error: unknown): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return "The browser does not let this page see the camera. Allow it beside the page's address, then try again.";
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Connect one, or record the screen alone.';
    case 'NotReadableError':
      return 'Another program may be using the camera. Close it there, then try again.';
    default:
      return 'The camera cannot be used here. You can record the screen alone.';
  }
}

/** The camera, clear or with a blurred background. */
export class Camera {
  private blurred: Blurred | null = null;
  /** Counts up, so that only the last of several changes counts. */
  private turn = 0;

  private constructor(
    private readonly own: MediaStreamTrack,
    private readonly onLost: (why: string) => void,
  ) {
    own.addEventListener('ended', () => onLost(noCamera(new DOMException('', 'NotFoundError'))));
  }

  static async open(id: string | undefined, onLost: (why: string) => void) {
    if (!canRecord()) throw new Error();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        ...(id ? { deviceId: { exact: id } } : {}),
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    });
    return new Camera(stream.getVideoTracks()[0]!, onLost);
  }

  /** The cameras, by id and name. Browsers tell the names only once one is open. */
  static async all(): Promise<[string, string][]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter(({ kind, deviceId }) => kind === 'videoinput' && deviceId)
      .map(({ deviceId, label }, i) => [deviceId, label || `Camera ${i + 1}`]);
  }

  get id() {
    return this.own.getSettings().deviceId ?? '';
  }

  /** What is shown and recorded. */
  get track() {
    return this.blurred?.track ?? this.own;
  }

  async blur(on: boolean) {
    const turn = ++this.turn;
    this.blurred?.stop();
    this.blurred = null;
    if (!on) return;
    const blurred = await blur(this.own, () =>
      this.onLost('The blur of the background stopped working, so the camera is off.'),
    );
    // It was closed or changed meanwhile.
    if (turn !== this.turn || this.own.readyState === 'ended') blurred.stop();
    else this.blurred = blurred;
  }

  close() {
    this.blurred?.stop();
    this.own.stop();
  }
}

/** Let the person choose a screen, a window or a tab. Null when they chose none. */
export async function chooseScreen(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      // The person is asked for it there, and some systems have none to give.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      // The canvas can be what is shown, as in a tutorial about it.
      ...{ selfBrowserSurface: 'include', systemAudio: 'include', surfaceSwitching: 'include' },
    });
  } catch (error) {
    if (error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name))
      return null;
    throw new Error(
      'The browser could not share the screen. Try again, or choose another window.',
      {
        cause: error,
      },
    );
  }
}

export interface Shot {
  screen?: File;
  camera?: File;
  /** How long it is, in seconds. */
  seconds: number;
  /** How many seconds later the camera's file begins than the one of the screen. */
  later: number;
  /** Whether the file of the screen has a sound that matters. */
  screenSounds: boolean;
  /** Whether the microphone was on. */
  spoken: boolean;
}

/** One file while it is recorded. */
class Reel {
  private readonly parts: Blob[] = [];
  private readonly recorder: MediaRecorder;
  private readonly over: Promise<void>;
  startedAt = 0;

  constructor(
    private readonly name: string,
    tracks: MediaStreamTrack[],
    bits: number,
  ) {
    const mimeType = KINDS.find((kind) => MediaRecorder.isTypeSupported(kind));
    this.recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType,
      videoBitsPerSecond: bits,
      audioBitsPerSecond: 128_000,
    });
    this.recorder.ondataavailable = ({ data }) => void (data.size && this.parts.push(data));
    this.over = new Promise((done) => (this.recorder.onstop = () => done()));
  }

  start() {
    return new Promise<void>((done, fail) => {
      this.recorder.onstart = () => {
        this.startedAt = performance.now();
        done();
      };
      this.recorder.onerror = () => fail(new Error('The browser could not record this.'));
      // In parts, so that the browser can put them on the disk.
      this.recorder.start(2000);
    });
  }

  /** Give it up. */
  drop() {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
  }

  async stop(): Promise<File> {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    await this.over;
    const type = this.recorder.mimeType.split(';')[0]!;
    const file = new File(this.parts, `${this.name}.${type === 'video/mp4' ? 'mp4' : 'webm'}`, {
      type,
    });
    if (!file.size) throw new Error('Nothing was recorded.');
    return file;
  }
}

/** A recording, from when it is ready to start until it is stopped. */
export class Shooting {
  private readonly context = new AudioContext();
  private readonly screen?: Reel;
  private readonly camera?: Reel;
  private startedAt = 0;
  private closed = false;

  constructor(
    private readonly from: {
      screen?: MediaStream;
      camera?: MediaStreamTrack;
      mic?: MediaStreamTrack;
    },
  ) {
    const { screen, camera, mic } = from;
    const sound = screen?.getAudioTracks()[0];
    // What is said goes with the face, or with the screen when there is no face.
    if (screen)
      this.screen = new Reel(
        'screen',
        [screen.getVideoTracks()[0]!, this.mixed(sound, camera ? undefined : mic)],
        8_000_000,
      );
    if (camera) this.camera = new Reel('camera', [camera, this.mixed(mic)], 5_000_000);
  }

  /** Sounds as one track, which has one also while all are silent: a file without says its length wrong. */
  private mixed(...tracks: (MediaStreamTrack | undefined)[]) {
    const to = new MediaStreamAudioDestinationNode(this.context);
    const silence = new ConstantSourceNode(this.context, { offset: 0 });
    silence.connect(to);
    silence.start();
    for (const track of tracks) {
      if (!track) continue;
      const mediaStream = new MediaStream([track]);
      new MediaStreamAudioSourceNode(this.context, { mediaStream }).connect(to);
    }
    return to.stream.getAudioTracks()[0]!;
  }

  /** Start to record. It has begun when this is done. */
  async start() {
    await this.context.resume();
    if (this.closed) return;
    await Promise.all([this.screen?.start(), this.camera?.start()]);
    this.startedAt = performance.now();
  }

  /** Seconds since the recording began. */
  get time() {
    return (performance.now() - this.startedAt) / 1000;
  }

  async stop(): Promise<Shot> {
    const seconds = this.time;
    const [screen, camera] = await Promise.all([this.screen?.stop(), this.camera?.stop()]);
    const later =
      this.screen && this.camera ? (this.camera.startedAt - this.screen.startedAt) / 1000 : 0;
    const { mic, screen: shared } = this.from;
    return {
      ...(screen ? { screen } : {}),
      ...(camera ? { camera } : {}),
      seconds,
      later,
      screenSounds: !!shared?.getAudioTracks().length || (!camera && !!mic),
      spoken: !!mic,
    };
  }

  /** Let go of the screen and the sound. The camera and the microphone stay, for another one. */
  close() {
    this.closed = true;
    this.screen?.drop();
    this.camera?.drop();
    this.from.screen?.getTracks().forEach((track) => track.stop());
    void this.context.close().catch(() => {});
  }
}
