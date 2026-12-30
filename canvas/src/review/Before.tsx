// The clip as it is, beside the one with a suggestion: a second frame that keeps the same time.
import { useEffect, useMemo, useState } from 'react';
import { timelineOf } from '../clip';
import type { Editor } from '../editor';
import { useEditor } from '../hooks';
import { Frame, type Host } from '../Frame';
import type { ToFrame } from '../protocol';
import { drawingsIn, usedBy } from '../rows';
import { voicedIn } from '../sounds';
import * as studio from '../studio';
import { landed } from '../timing';
import { tracksOf } from './suggestions';

class Before implements Host {
  private post: ((message: ToFrame) => void) | null = null;
  private stop: (() => void) | null = null;
  /** What the frame has each scene from, or that is on its way to it. */
  private given = new Map<string, string>();
  /** The kit and theme that the frame has, or that are on their way. */
  private lookFor = '';
  /** The captions that it has, and the videos. */
  private captioned = '';
  private filmed = new Map<string, Blob>();

  constructor(
    private readonly editor: Editor,
    private readonly onPaper: (paper: string) => void,
  ) {}

  attach(post: (message: ToFrame) => void) {
    this.post = post;
    this.given.clear();
    this.lookFor = this.captioned = '';
    this.filmed.clear();
    void this.feed();
    this.stop = this.editor.onTime(() => this.tick());
    return () => {
      this.stop?.();
      this.stop = this.post = null;
    };
  }

  /** The scene in the preview, as it is in the clip, or the one that would be taken out of it. */
  private here() {
    const scene = this.editor.review.goes()?.id ?? this.editor.getState().scene;
    return this.editor.live.scenes.find((s) => s.id === scene);
  }

  /** Give the frame the look of the clip as it is, which a suggestion can change. */
  private async look() {
    const { kit, theme, colors } = this.editor.live;
    const wanted = `${kit}/${theme}/${JSON.stringify(colors)}`;
    if (this.lookFor === wanted) return;
    this.lookFor = wanted;
    const look = await studio.kit(this.editor.path).catch(() => null);
    if (this.lookFor !== wanted) return;
    // Asked for again with the next change, or when the connection is back.
    if (!look) return void (this.lookFor = '');
    this.onPaper(look.paper);
    this.post?.({ type: 'look', look });
    this.given.clear();
    void this.feed();
  }

  async feed() {
    if (!this.post) return;
    void this.look();
    this.giveMedia();
    const scene = this.here();
    const { live, path } = this.editor;
    const code = scene && live.code[scene.id];
    if (code === undefined) return this.tick();
    const { id, seconds } = scene!;
    // As it was drawn from its rows and diagrams, which can change without its code.
    const rows = usedBy(code, live);
    const key = code + JSON.stringify([rows, drawingsIn(code, live.drawings)]);
    if (this.given.get(id) === key) {
      this.post({ type: 'timeline', id, timeline: timelineOf(live, id), length: seconds });
      return this.tick();
    }
    this.given.set(id, key);
    const made = await studio.compile(path, id, code, rows).catch(() => null);
    if (this.given.get(id) !== key) return;
    if (!made) return void this.given.delete(id);
    if ('problem' in made) return;
    const pictures = await Promise.all(
      made.pictures.map((src) => studio.picture(path, src).catch(() => '')),
    );
    if (this.given.get(id) !== key) return;
    // The timing can have changed meanwhile.
    const { live: now } = this.editor;
    const length = now.scenes.find((s) => s.id === id)?.seconds;
    if (length === undefined) return void this.given.delete(id);
    this.post?.({
      type: 'scene',
      scene: {
        id,
        code: made.code,
        modules: made.modules,
        timeline: timelineOf(now, id),
        width: now.width,
        height: now.height,
        length,
        pictures: Object.fromEntries(made.pictures.map((name, i) => [name, pictures[i]!])),
      },
    });
  }

  /** The videos that the canvas has already, and the captions of the clip as it is. */
  private giveMedia() {
    for (const [src, file] of this.editor.films()) {
      if (this.filmed.get(src) === file) continue;
      this.filmed.set(src, file);
      this.post?.({ type: 'film', src, file });
    }
    const cues = this.editor.cuesFor(this.editor.live);
    const voiced = voicedIn(this.editor.live, this.editor.getState().mix);
    const look = this.editor.live.captionLook;
    const text = JSON.stringify([cues, voiced, look]);
    if (text === this.captioned) return;
    this.captioned = text;
    this.post?.({ type: 'captions', cues, look, voiced });
  }

  private tick() {
    const scene = this.here();
    const length = scene?.seconds ?? 0;
    // One that would be taken out has no time in what plays, and shows as it looks best.
    const time =
      scene && this.editor.review.goes()
        ? landed(tracksOf(this.editor.live, scene.id), length)
        : Math.min(this.editor.time, length);
    this.post?.({ type: 'show', id: scene?.id ?? null, time, still: false });
  }

  heard(message: { type: string }) {
    if (message.type === 'loaded') this.tick();
  }
}

export function BeforeFrame() {
  const [editor, { scene, clip, connection, filmed, mix, language, captionsShow }] = useEditor();
  const [paper, setPaper] = useState<string>();
  const before = useMemo(() => new Before(editor, setPaper), [editor]);
  const { live } = editor;
  const gone = editor.review.goes();
  useEffect(
    () => void before.feed(),
    [before, live, scene, gone?.id, connection, filmed, mix, language, captionsShow],
  );
  const there = gone !== null || live.scenes.some((s) => s.id === scene);
  return (
    <div className="mc-room" style={{ '--shape': clip.width / clip.height } as React.CSSProperties}>
      <div className="mc-frame" style={{ background: paper }}>
        <Frame host={before} title="Before" />
        {!there && <p className="mc-waiting">This scene is not in the clip yet.</p>}
        <span className="mc-version">{gone ? `Before: ${gone.name}` : 'Before'}</span>
      </div>
    </div>
  );
}
