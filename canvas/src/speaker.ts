// Plays the mixed sound of the clip along with the playhead. The sound is the one that goes into the
// video, so what is heard here is what is exported.

/** How far sound and picture may be apart before the sound is started again, in seconds. */
const APART = 0.1;
/** A short fade at each start and stop, so that nothing clicks. */
const FADE = 0.01;

export class Speaker {
  private context: AudioContext | null = null;
  private sound: AudioBuffer | null = null;
  private now: { node: AudioBufferSourceNode; gain: GainNode; at: number; when: number } | null =
    null;
  private asked = 0;

  /** A page that is hidden stands still, and its sound with it. It goes on with the next frame. */
  private readonly hidden = () => void (document.hidden && this.stop());

  constructor() {
    document.addEventListener('visibilitychange', this.hidden);
  }

  /** Play this from now on, or nothing. What plays goes on until the new sound is there. */
  async load(url: string | null) {
    const mine = ++this.asked;
    if (url === null) {
      this.stop();
      this.sound = null;
      return;
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error('The sound could not be loaded.');
    // Not with the context that plays, which a page may only have once the person has pressed something.
    const reader = new OfflineAudioContext(2, 1, 48000);
    const sound = await reader.decodeAudioData(await response.arrayBuffer());
    if (mine !== this.asked) return;
    this.stop();
    this.sound = sound;
  }

  /** Be at `time` of the clip, in seconds, and sound while it plays. */
  follow(time: number | null, playing: boolean) {
    const { sound } = this;
    if (!playing || time === null || !sound || time >= sound.duration) return this.stop();
    if (!this.context) {
      // A browser lets a page sound only after the person has pressed something in it.
      if (!navigator.userActivation?.hasBeenActive) return;
      this.context = new AudioContext();
    }
    const { context, now } = this;
    if (context.state !== 'running') return void context.resume().catch(() => {});
    // What is played now is heard a moment later.
    const ahead = time + (context.outputLatency || context.baseLatency || 0);
    if (now && Math.abs(now.at + context.currentTime - now.when - ahead) < APART) return;
    this.stop();
    const node = new AudioBufferSourceNode(context, { buffer: sound });
    const gain = new GainNode(context, { gain: 0 });
    node.connect(gain).connect(context.destination);
    const when = context.currentTime;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(1, when + FADE);
    node.start(when, Math.min(ahead, sound.duration));
    this.now = { node, gain, at: ahead, when };
  }

  private stop() {
    const { now, context } = this;
    if (!now || !context) return;
    this.now = null;
    const end = context.currentTime + FADE;
    now.gain.gain.cancelScheduledValues(context.currentTime);
    now.gain.gain.setValueAtTime(now.gain.gain.value, context.currentTime);
    now.gain.gain.linearRampToValueAtTime(0, end);
    now.node.stop(end);
  }

  close() {
    this.asked++;
    this.stop();
    document.removeEventListener('visibilitychange', this.hidden);
    void this.context?.close().catch(() => {});
    this.context = null;
  }
}
