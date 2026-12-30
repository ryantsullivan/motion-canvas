// Captions from what is said in recordings, and an AI voice where the kit allows one. The engine does the
// work with models on this machine, and the page puts what comes of it into the clip, as a step of the
// person's.
import { setCaptions, setScene } from './clip';
import type { Editor, State } from './editor';
import { piecesOf } from './films';
import { addCues, freshCueId, removeCues, type Cue } from './sounds';
import * as studio from './studio';
import { replacedBy } from './takes';

/** What a model is needed for. */
export type Job =
  { kind: 'captions'; scene?: string; src?: string } | { kind: 'voice'; scenes: string[] };

export type Speaking =
  /** The model has to be downloaded first, which only the person decides. */
  | { at: 'asks'; model: studio.Model; job: Job; problem: string | null }
  | { at: 'works'; on: 'model' | Job['kind']; done: number; id: number | null }
  | { at: 'failed'; problem: string; job: Job };

/** How often the page asks how far it is. */
const EVERY = 300;

/** Whether there is a recording in a scene, or anywhere, in which somebody could speak. */
export function canHear({ clip, media }: State, scene?: string): boolean {
  const sounds = (src: string) => media.find((item) => item.file === src)?.sound === true;
  const here = clip.scenes.filter((s) => (scene === undefined ? !s.hidden : s.id === scene));
  const films = here.flatMap(({ id }) =>
    Object.values(clip.timelines[id]?.tracks ?? {}).flatMap((track) => piecesOf(track)),
  );
  return (
    films.some((piece) => !piece.muted && sounds(piece.src)) ||
    clip.audio.some(
      (cue) =>
        cue.kind === 'narration' &&
        !cue.muted &&
        (cue.scene === undefined || here.some(({ id }) => id === cue.scene)),
    )
  );
}

export class Speech {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** Counts up, so that what was stopped does not come back. */
  private turn = 0;
  /** Whether the engine is asked to begin something now. */
  private asking = false;
  /** What goes on, or was asked for last. */
  private job: Job | null = null;
  /** Recordings that are to have captions once what goes on is done. */
  private waiting: Job[] = [];

  constructor(private readonly editor: Editor) {}

  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }

  private show(speech: Speaking | null) {
    this.editor.set({ speech, speechShows: speech !== null });
  }

  /** Go on with the next recording that waits. */
  private next() {
    const job = this.waiting.shift();
    if (job) void this.start(job);
  }

  /** Write captions from what is said, or have the script read. One at a time. */
  async start(job: Job) {
    if (this.asking || this.editor.getState().speech?.at === 'works') {
      // A new recording has its turn afterwards. Anything else can be asked for again.
      const same = (other: Job | null) => JSON.stringify(other) === JSON.stringify(job);
      if (job.kind === 'captions' && job.src && !same(this.job) && !this.waiting.some(same)) {
        this.waiting.push(job);
        this.editor.say('The captions of this recording are written next.');
      }
      return this.editor.set({ speechShows: true });
    }
    const turn = ++this.turn;
    this.asking = true;
    this.job = job;
    let given: studio.Begun | null = null;
    // Before the engine answers, which can take a moment.
    this.show({ at: 'works', on: job.kind, done: 0, id: null });
    const { path } = this.editor;
    try {
      const begun =
        job.kind === 'captions'
          ? await studio.listen(path, job)
          : await studio.speak(path, job.scenes);
      given = begun;
      if (turn !== this.turn) return;
      if ('id' in begun) return this.follow(begun.id, job.kind, job);
      const { models } = await studio.speech(path);
      const model = models.find(({ id }) => id === begun.needs)!;
      if (turn === this.turn) this.show({ at: 'asks', model, job, problem: null });
    } catch (error) {
      if (turn === this.turn) this.fail(error, job);
    } finally {
      this.asking = false;
      if (turn !== this.turn) {
        // It was given up while the engine began.
        if (given && 'id' in given) void studio.stopSpeech(given.id).catch(() => {});
        this.next();
      }
    }
  }

  /** The person agreed to a download. */
  async download() {
    const { speech } = this.editor.getState();
    if (speech?.at !== 'asks') return;
    const turn = ++this.turn;
    try {
      const { id } = await studio.fetchModel(speech.model.id);
      if (turn === this.turn) this.follow(id, 'model', speech.job, speech.model);
    } catch (error) {
      if (turn === this.turn) this.show({ ...speech, problem: message(error) });
    }
  }

  /** The person has the files of the model from somewhere else. */
  async take(files: File[]) {
    const { speech } = this.editor.getState();
    if (speech?.at !== 'asks' || !files.length) return;
    const turn = ++this.turn;
    try {
      let whole = false;
      for (const file of files) {
        const { model, here } = await studio.takeModel(file);
        whole ||= model === speech.model.id && here;
      }
      if (turn !== this.turn) return;
      if (whole) return void this.start(speech.job);
      this.show({ ...speech, problem: 'That was one part of it. Choose the other files too.' });
    } catch (error) {
      if (turn === this.turn) this.show({ ...speech, problem: message(error) });
    }
  }

  /** Give up what is asked or done. */
  stop() {
    const { speech } = this.editor.getState();
    this.turn++;
    clearTimeout(this.timer);
    if (speech?.at === 'works' && speech.id !== null)
      void studio.stopSpeech(speech.id).catch(() => {});
    this.show(null);
    // A no to the model is one for all that need it.
    if (speech?.at === 'asks') this.waiting = [];
    // What is being asked for goes on by itself once it is answered.
    if (!this.asking) this.next();
  }

  private fail(error: unknown, job: Job) {
    this.show({ at: 'failed', problem: message(error), job });
  }

  private follow(id: number, on: 'model' | Job['kind'], job: Job, model?: studio.Model) {
    const turn = this.turn;
    this.editor.set({ speech: { at: 'works', on, done: 0, id } });
    const ask = async () => {
      if (this.closed || turn !== this.turn) return;
      try {
        const { done, problem, stopped, result } = await studio.speechTask(id);
        if (this.closed || turn !== this.turn) return;
        if (stopped) {
          this.show(null);
          return this.next();
        }
        if (problem && model) return this.show({ at: 'asks', model, job, problem });
        if (problem) return this.show({ at: 'failed', problem, job });
        if (result) {
          this.editor.set({ speech: null, speechShows: false });
          if (on === 'model') return void this.start(job);
          this.land(result);
          return this.next();
        }
        this.editor.set({ speech: { at: 'works', on, done, id } });
      } catch (error) {
        // A page that lost the engine for a moment asks again.
        if (!(error instanceof studio.Away)) return this.fail(error, job);
      }
      this.timer = setTimeout(() => void ask(), EVERY);
    };
    void ask();
  }

  private land({
    language,
    cues,
    new: count = 0,
    takes,
  }: NonNullable<studio.SpeechTask['result']>) {
    const { editor } = this;
    if (language !== undefined && cues) {
      editor.change((doc) => setCaptions(doc, language, cues));
      editor.showCaptions({ language, captionsShow: true });
      editor.say(
        count === 1
          ? 'One caption was written. Check its words.'
          : `${count} captions were written. Check their words, names and numbers above all.`,
      );
    }
    if (!takes?.length) return;
    let longer = 0;
    editor.change((doc, clip) => {
      const scenes = takes.map(({ scene }) => scene);
      removeCues(doc, clip, replacedBy(clip, scenes, scenes));
      const said: Cue[] = [];
      for (const { scene, src, seconds } of takes) {
        const id = freshCueId(`voice-${scene}`, clip, said);
        said.push({ id, kind: 'narration', src, scene, out: seconds, generated: true });
        const has = clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
        if (seconds <= has) continue;
        longer++;
        setScene(doc, scene, { seconds: Math.ceil(seconds * 10) / 10 });
      }
      addCues(doc, clip, said);
    });
    const unsure = [...new Set(takes.flatMap((take) => take.unsure))];
    editor.say(
      [
        'The AI voice is on the timeline.',
        longer && 'Scenes that were too short for it are longer now.',
        unsure.length && `Listen to how it says ${unsure.slice(0, 5).join(', ')}.`,
      ]
        .filter(Boolean)
        .join(' '),
      unsure.length > 0,
    );
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
