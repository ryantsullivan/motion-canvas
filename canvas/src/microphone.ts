// The microphone: which ones there are, how loud it is, and one recording of it.

/** The kinds of file that browsers can record, the best first. */
const KINDS = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** Samples a second of a take, as the engine mixes them. */
const RATE = 48000;

/**
 * What a browser recorded, as a WAV file. Each browser records another kind, some of which take the
 * engine seconds to read, and this one is the same from all and read at once.
 */
export function toWav(samples: Float32Array): File {
  const bytes = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at: number, text: string) =>
    [...text].forEach((letter, i) => bytes.setUint8(at + i, letter.charCodeAt(0)));
  word(0, 'RIFF');
  bytes.setUint32(4, 36 + samples.length * 2, true);
  word(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  // Whole numbers, one channel.
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, RATE, true);
  bytes.setUint32(28, RATE * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  word(36, 'data');
  bytes.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) =>
    bytes.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true),
  );
  return new File([bytes.buffer], 'narration.wav', { type: 'audio/wav' });
}

/** Why there is no microphone, in the person's words. */
export function whyNot(error: unknown): string {
  const other = 'You can also use a recording made elsewhere.';
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return `The browser does not let this page hear the microphone. Allow it beside the page's address, then try again. ${other}`;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `No microphone was found. Connect one, then try again. ${other}`;
    case 'NotReadableError':
      return `Another program may be using the microphone. Close it there, then try again. ${other}`;
    default:
      return `The microphone cannot be used here. ${other}`;
  }
}

export class Microphone {
  private readonly context = new AudioContext();
  private readonly meter = new AnalyserNode(this.context, { fftSize: 1024 });
  private readonly samples = new Float32Array(1024);
  private recorder: MediaRecorder | null = null;
  private parts: Blob[] = [];
  /** When everything of the recording is here. */
  private over: Promise<void> = Promise.resolve();
  private startedAt = 0;

  private constructor(
    private readonly stream: MediaStream,
    /** Called when it is unplugged, or the person takes the permission back. */
    onLost: () => void,
  ) {
    new MediaStreamAudioSourceNode(this.context, { mediaStream: stream }).connect(this.meter);
    stream.getAudioTracks()[0]?.addEventListener('ended', onLost);
  }

  static async open(id: string | undefined, onLost: () => void) {
    // Only a page on this machine, or one with a secure address, has microphones.
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') throw new Error();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(id ? { deviceId: { exact: id } } : {}),
        channelCount: 1,
        // Made for calls, it takes away parts of a voice.
        echoCancellation: false,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    return new Microphone(stream, onLost);
  }

  /** The microphones, by id and name. Browsers tell the names only once one is open. */
  static async all(): Promise<[string, string][]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter(({ kind, deviceId }) => kind === 'audioinput' && deviceId)
      .map(({ deviceId, label }, i) => [deviceId, label || `Microphone ${i + 1}`]);
  }

  get id() {
    return this.stream.getAudioTracks()[0]?.getSettings().deviceId ?? '';
  }

  /** What it hears, for a recording of more than the voice. */
  get track() {
    return this.stream.getAudioTracks()[0]!;
  }

  /** How loud it is now, from 0 to 1, as an ear judges it. */
  level() {
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
    this.meter.getFloatTimeDomainData(this.samples);
    const peak = this.samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    return Math.min(1, Math.max(0, 1 + (20 * Math.log10(peak || 1e-5)) / 60));
  }

  /** Start to record. It has begun when this is done. */
  async start() {
    const type = KINDS.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(this.stream, {
      mimeType: type,
      audioBitsPerSecond: 128_000,
    });
    this.recorder = recorder;
    this.parts = [];
    // A browser that ends the recording by itself, as when it is unplugged, gives it then.
    recorder.ondataavailable = ({ data }) => void this.parts.push(data);
    this.over = new Promise((done) => (recorder.onstop = () => done()));
    await new Promise<void>((done, fail) => {
      recorder.onstart = () => done();
      recorder.onerror = () => fail(new Error());
      recorder.start();
    });
    this.startedAt = performance.now();
  }

  /** Seconds since the recording began. */
  get time() {
    return (performance.now() - this.startedAt) / 1000;
  }

  /** End the recording and give it. */
  async stop(): Promise<File> {
    const { recorder } = this;
    this.recorder = null;
    if (!recorder) throw new Error('Nothing was recorded.');
    if (recorder.state !== 'inactive') recorder.stop();
    await this.over;
    const recorded = await new Blob(this.parts).arrayBuffer();
    if (!recorded.byteLength) throw new Error('Nothing was recorded.');
    const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(recorded);
    // The one channel that was asked for, or the first where a browser gives two.
    return toWav(sound.getChannelData(0));
  }

  close() {
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.recorder = null;
    this.stream.getTracks().forEach((track) => track.stop());
    void this.context.close().catch(() => {});
  }
}
