// The copies of videos that the preview plays. The engine makes them, which takes a moment the first
// time, and the page hands them to the preview's frame, since that can load nothing by itself.
import * as studio from './studio';

/** How far a copy is: a part from 0 to 1, or why there will be none. One that is ready is not told. */
export type Copy = { done: number } | { problem: string };

const AGAIN = 400;
const LATER = 2000;

export class Previews {
  /** Those that are here, each with the version of its file. */
  private files = new Map<string, { version: string; file: Blob }>();
  private copies: Record<string, Copy> = {};
  /** What is asked for now, by name, with the version. */
  private asking = new Map<string, string>();
  private closed = false;

  constructor(
    private path: string,
    private on: {
      copies: (copies: Record<string, Copy>) => void;
      ready: (src: string, file: Blob) => void;
    },
  ) {}

  close() {
    this.closed = true;
  }

  /** Those that can play now. */
  here = () => [...this.files].map(([src, { file }]) => [src, file] as const);

  /** Give the frame everything again, after it started anew. */
  again() {
    this.files.forEach(({ file }, src) => this.on.ready(src, file));
  }

  /** Get what the scenes play, of what the clip has. */
  want(srcs: Iterable<string>, items: studio.Item[]) {
    const wanted = new Set(srcs);
    for (const src of wanted) {
      const item = items.find(({ file }) => file === src);
      if (!item) {
        this.tell(src, { problem: `The video ${src} is not in the clip's folder.` });
        continue;
      }
      const { version, problem } = item;
      if (this.files.get(src)?.version === version) continue;
      if (this.asking.get(src) === version) continue;
      if (problem) {
        this.tell(src, { problem });
        continue;
      }
      this.asking.set(src, version);
      void this.get(src, version);
    }
    for (const src of Object.keys(this.copies)) if (!wanted.has(src)) this.tell(src, null);
  }

  private tell(src: string, copy: Copy | null) {
    if (JSON.stringify(this.copies[src] ?? null) === JSON.stringify(copy)) return;
    const { [src]: _, ...others } = this.copies;
    this.copies = copy ? { ...others, [src]: copy } : others;
    this.on.copies(this.copies);
  }

  private async get(src: string, version: string) {
    const current = () => !this.closed && this.asking.get(src) === version;
    const wait = (time: number) => new Promise((done) => setTimeout(done, time));
    while (current()) {
      try {
        const film = await studio.film(this.path, src);
        if (!current()) return;
        if (!(film instanceof Blob)) {
          this.tell(src, film);
          await wait(AGAIN);
          continue;
        }
        this.files.set(src, { version, file: film });
        this.asking.delete(src);
        this.tell(src, null);
        this.on.ready(src, film);
      } catch (error) {
        if (error instanceof studio.Away) {
          await wait(LATER);
          continue;
        }
        if (!current()) return;
        this.asking.delete(src);
        this.tell(src, { problem: error instanceof Error ? error.message : String(error) });
        return;
      }
    }
  }
}
