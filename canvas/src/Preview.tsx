import type { ReactNode } from 'react';
import { IconButton, type Command, type MenuEntry } from '@canvas/design';
import type { BarCommands } from './Beside';
import { Waiting } from './Bringing';
import { Frame } from './Frame';
import { useEditor, useReview, useTime } from './hooks';
import {
  Captions,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  TriangleAlert,
  Volume2,
  VolumeX,
} from './icons';
import { Overlay } from './Overlay';
import { BeforeFrame } from './review/Before';
import { SeenSuggestion, SuggestionsWait } from './review/ReviewStrip';
import { Undrawn } from './Start';
import { clock, lengthOf, spans } from './timing';
import { useWatching, watch } from './watch';

/** The frame as large as there is room for, with what is in the way of seeing the scene. */
export function Preview({
  groups,
  bar,
  first,
  corners,
}: {
  groups: MenuEntry[][];
  bar: BarCommands;
  /** Ways to begin a scene that nothing is drawn in. */
  first: Command[];
  /** What stands at both ends of the line under it. */
  corners: [left: ReactNode, right: ReactNode];
}) {
  const [editor, state] = useEditor();
  const { clip, scene, compiled, failed, loaded, marked, claude } = state;
  const here = clip.scenes.find((s) => s.id === scene);
  const built = scene !== null && clip.code[scene] !== undefined;
  const problem = scene !== null && (compiled[scene]?.problem ?? failed[scene]);
  const waiting = built && !problem && !loaded.has(scene);
  const [{ covers }, { beside }] = useReview();
  return (
    <section className="mc-preview" aria-label="Preview" data-region tabIndex={-1}>
      <div
        className="mc-rooms"
        // On the whole screen a press on the picture plays or stops, as in any player.
        onClick={(e) => {
          if (!document.fullscreenElement || !built) return;
          if (!(e.target as HTMLElement).closest('button')) editor.toggle();
        }}
      >
        {beside && covers && <BeforeFrame />}
        <div
          className="mc-room"
          style={{ '--shape': clip.width / clip.height } as React.CSSProperties}
        >
          <div
            className="mc-frame"
            data-claude={
              (claude?.scene === scene && scene !== null) || marked?.scene === scene || undefined
            }
            style={{ background: state.kit?.paper }}
          >
            <Frame host={editor} title="Preview" />
            {built && <Overlay groups={groups} bar={bar} />}
            {waiting && <p className="mc-waiting">Loading the scene</p>}
            <Waiting />
            {beside && covers && <span className="mc-version">After</span>}
            {here && !built && <Undrawn name={here.name} picture={here.picture} insert={first} />}
          </div>
        </div>
      </div>
      {problem && (
        <div className="mc-problem" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <div>
            <strong>
              {loaded.has(scene)
                ? 'The last change to this scene does not work, so you see it as it was.'
                : 'This scene cannot be drawn.'}
            </strong>{' '}
            Ask the AI in the chat to repair it, or undo.
            <details>
              <summary>What went wrong</summary>
              {problem}
            </details>
          </div>
        </div>
      )}
      <SeenSuggestion />
      <Transport corners={corners} />
    </section>
  );
}

/** Where the playhead is, in words and on a line, and the buttons that move it. */
function Transport({ corners }: { corners: [ReactNode, ReactNode] }) {
  const [editor, state] = useEditor();
  const { clip, scene, playing, loop, captionsShow, hearing } = state;
  const watching = useWatching();
  const all = spans(clip.scenes);
  const span = all.find((s) => s.scene.id === scene);
  const here = clip.scenes.find((s) => s.id === scene);
  const total = lengthOf(clip.scenes);
  const now = useTime<HTMLSpanElement>(
    (element, at) => (element.textContent = clock((span?.start ?? 0) + at)),
  );
  const left = useTime<HTMLSpanElement>((element, at) => {
    if (here) element.textContent = `${Math.max(0, here.seconds - at).toFixed(1)} s left`;
  });
  const seek = useTime<HTMLInputElement>((element, at) => {
    const time = (span?.start ?? 0) + at;
    element.value = String(time);
    element.setAttribute('aria-valuetext', `${clock(time)} of ${clock(total)}`);
  });
  const step = (by: number) => {
    const at = clip.scenes.findIndex((s) => s.id === scene);
    const next = clip.scenes[at + by];
    if (next) editor.goToScene(next.id);
    else if (by < 0) editor.seek(0);
  };
  const index = clip.scenes.findIndex((s) => s.id === scene);
  return (
    <div className="mc-transport">
      <input
        ref={seek}
        className="mc-seek"
        type="range"
        aria-label="Time in the clip"
        min={0}
        max={total}
        step={1 / clip.fps}
        defaultValue={0}
        onChange={(e) => editor.goTo(Math.min(e.target.valueAsNumber, total - 0.5 / clip.fps))}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          const scenes = { ArrowUp: -1, ArrowDown: 1 }[e.key];
          if (e.altKey || e.ctrlKey || e.metaKey || (!by && !scenes && e.key !== ' ')) return;
          // The same as anywhere else, and not what the browser does with a line like this.
          e.preventDefault();
          e.stopPropagation();
          if (by) editor.byFrames(by * (e.shiftKey ? clip.fps : 1));
          else if (scenes) step(scenes);
          else editor.toggle();
        }}
      />
      <span className="mc-time">
        {corners[0]}
        <span ref={now} className="mc-now" />
        <span className="mc-total">of {clock(total)}</span>
      </span>
      <span className="mc-buttons">
        <IconButton
          label="Scene before"
          shortcut="ArrowUp"
          disabled={index < 0}
          onClick={() => step(-1)}
        >
          <SkipBack size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          label={playing ? 'Pause' : 'Play'}
          shortcut="Space"
          className="mc-play"
          disabled={index < 0}
          onClick={editor.toggle}
        >
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
        </IconButton>
        <IconButton
          label="Next scene"
          shortcut="ArrowDown"
          disabled={index < 0 || index === clip.scenes.length - 1}
          onClick={() => step(1)}
        >
          <SkipForward size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Repeat this scene"
          shortcut="L"
          pressed={loop}
          onClick={editor.toggleLoop}
        >
          <Repeat size={16} aria-hidden="true" />
        </IconButton>
        {Object.keys(clip.captions).length > 0 && (
          <IconButton
            label="Show captions"
            shortcut="C"
            pressed={captionsShow}
            onClick={() => editor.showCaptions({ captionsShow: !captionsShow })}
          >
            <Captions size={16} aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label="Hear the sound"
          shortcut="M"
          pressed={hearing}
          onClick={editor.toggleHearing}
        >
          {hearing ? (
            <Volume2 size={16} aria-hidden="true" />
          ) : (
            <VolumeX size={16} aria-hidden="true" />
          )}
        </IconButton>
        <IconButton
          label={watching ? 'Leave full screen' : 'Watch it full screen'}
          shortcut="F"
          onClick={() => watch(editor)}
        >
          {watching ? (
            <Minimize size={16} aria-hidden="true" />
          ) : (
            <Maximize size={16} aria-hidden="true" />
          )}
        </IconButton>
      </span>
      <span className="mc-here">
        <SuggestionsWait />
        {here && (
          <>
            <span className="mc-here-name">{here.name}</span>
            <span ref={left} />
          </>
        )}
        {corners[1]}
      </span>
    </div>
  );
}
