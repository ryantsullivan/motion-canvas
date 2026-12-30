// The sounds of the clip on the timeline: a row for each kind, under the scenes and on the same time.
import { useMemo, useState, type PointerEvent } from 'react';
import { Button, CommandDropdown, ContextMenu, IconButton, type MenuEntry } from '@canvas/design';
import type { Clip } from './clip';
import { drag } from './dragging';
import { useEditor, useTime } from './hooks';
import { Plus, TriangleAlert, Volume2, VolumeX } from './icons';
import {
  KINDS,
  PEAKS,
  endsOf,
  movedTo,
  placeOf,
  soundName,
  standIn,
  trimmed,
  type Cue,
  type Place,
  type Recording,
} from './sounds';
import { toggleMute } from './soundActions';
import { inSeconds, lengthOf, onFrame, snap, spans } from './timing';

/** How near, in pixels, something dragged jumps to something else. */
const REACH = 6;

const percent = (part: number) => `${part * 100}%`;

/** How loud a recording is along the part of it that plays. */
function Wave({ recording, from, length }: { recording: Recording; from: number; length: number }) {
  const path = useMemo(() => {
    const first = Math.round(from * PEAKS);
    const part = recording.peaks.slice(first, first + Math.max(1, Math.round(length * PEAKS)));
    // No more lines than there can be pixels for.
    const each = Math.max(1, Math.ceil(part.length / 400));
    const top = Math.max(20, ...recording.peaks);
    const lines: string[] = [];
    for (let i = 0; i < part.length; i += each) {
      const tall = Math.max(0.5, (Math.max(...part.slice(i, i + each)) / top) * 9);
      lines.push(`M${i + each / 2} ${10 - tall}V${10 + tall}`);
    }
    return { d: lines.join(''), wide: Math.max(1, part.length), each };
  }, [recording, from, length]);
  return (
    <svg
      className="mc-wave"
      viewBox={`0 0 ${path.wide} 20`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={path.d} strokeWidth={path.each * 0.7} />
    </svg>
  );
}

/** The button that adds a sound. */
export function AddSound({ groups }: { groups: MenuEntry[][] }) {
  const [editor] = useEditor();
  return (
    <CommandDropdown
      align="start"
      label="Add a sound"
      groups={groups}
      disabled={!editor.editable}
      trigger={
        <Button variant="ghost" size="sm" className="mc-add-sound">
          <Plus size={14} aria-hidden="true" />
          Sound
        </Button>
      }
    />
  );
}

export function Sounds({
  total,
  forSound,
  adding,
}: {
  /** How many seconds the timeline above shows. */
  total: number;
  forSound: MenuEntry[][];
  adding: MenuEntry[][];
}) {
  const [editor, state] = useEditor();
  const { clip, mix, sound, scene } = state;
  const [guide, setGuide] = useState<number | null>(null);
  const [onOne, setOnOne] = useState(false);
  const all = spans(clip.scenes);
  const here = all.find((span) => span.scene.id === scene);
  const head = useTime<HTMLSpanElement>((element, at) => {
    element.style.left = percent(((here?.start ?? 0) + at) / total);
    element.hidden = !here;
  });
  const rows = KINDS.map(([kind, name]) => ({
    kind,
    name,
    cues: shown(clip, kind),
  })).filter((row) => row.cues.length);
  if (!rows.length) return null;

  /** Drag a sound, or one end of it, from `grabbed` seconds of the clip. */
  const pull = (
    e: PointerEvent<HTMLElement>,
    cue: Cue,
    grabbed: number,
    change: (to: number) => Partial<Cue>,
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const press = () => editor.pickSound(cue.id);
    if (!editor.editable) return press();
    const width = e.currentTarget.closest('.mc-line-track')!.getBoundingClientRect().width;
    const others = clip.audio.flatMap((other) => {
      const place = other.id === cue.id ? null : placeOf(other, clip, mix);
      return place ? [place.start, place.start + place.length] : [];
    });
    const near = [0, ...all.map((span) => span.end), editor.clipTime(), ...others];
    drag(e, {
      press,
      move: (dx, _dy, event) => {
        const free = grabbed + (dx / width) * total;
        const [to, jumped] = event.altKey
          ? [free, false]
          : snap(free, near, (REACH / width) * total);
        setGuide(jumped ? to : null);
        editor.drag({ audio: { [cue.id]: change(jumped ? to : onFrame(to, clip.fps)) } });
      },
      drop: () => {
        setGuide(null);
        editor.dropSounds();
        editor.pickSound(cue.id);
      },
      cancel: () => {
        setGuide(null);
        editor.cancelDrag();
      },
    });
  };

  const bar = (cue: Cue, place: Place, lost: boolean) => {
    const problem = lost || mix.problems.some((p) => p.cue === cue.id);
    const recording = mix.recordings[cue.src ?? ''];
    const name = soundName(cue, clip);
    const ends = endsOf(cue);
    const { start, length } = place;
    const says = [
      `${name}, from ${inSeconds(start)}, ${inSeconds(length)} long`,
      cue.muted && 'muted',
      problem && 'has a problem',
    ];
    return (
      <div
        key={cue.id}
        role="button"
        tabIndex={0}
        className="mc-bar mc-sound"
        data-sound={cue.id}
        data-kind={cue.kind}
        data-on={cue.id === sound || undefined}
        data-muted={cue.muted || undefined}
        data-problem={problem || undefined}
        aria-pressed={cue.id === sound}
        aria-label={says.filter(Boolean).join(', ')}
        style={{ left: percent(start / total), width: percent(length / total) }}
        // The keys act on what is picked, so that has to be what has them.
        onFocus={() => cue.id !== sound && editor.pickSound(cue.id)}
        onPointerDown={(e) => {
          if (lost) {
            e.stopPropagation();
            return editor.pickSound(cue.id);
          }
          pull(e, cue, start, (to) =>
            movedTo(cue, place, Math.min(to, lengthOf(clip.scenes)), clip),
          );
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          editor.pickSound(cue.id);
        }}
      >
        {recording && <Wave recording={recording} from={cue.in ?? 0} length={length} />}
        {problem && <TriangleAlert size={12} aria-hidden="true" />}
        <span className="mc-sound-name">{name}</span>
        {(['start', 'end'] as const).map(
          (side) =>
            ends[side] &&
            !lost && (
              <span
                key={side}
                className="mc-edge"
                data-side={side}
                onPointerDown={(e) =>
                  pull(e, cue, side === 'start' ? start : start + length, (to) =>
                    trimmed(cue, place, side, to, clip, mix),
                  )
                }
              />
            ),
        )}
      </div>
    );
  };

  return (
    <ContextMenu
      label={onOne ? 'This sound' : 'Sounds'}
      groups={onOne ? forSound : adding}
      onOpen={({ target }) => {
        const id = target.closest<HTMLElement>('[data-sound]')?.dataset.sound;
        setOnOne(id !== undefined);
        if (id !== undefined && id !== sound) editor.pickSound(id);
      }}
    >
      <div className="mc-sounds" role="group" aria-label="Sounds">
        {rows.map(({ kind, name, cues }) => {
          const muted = cues.every((cue) => cue.muted);
          return (
            <div key={kind} className="mc-line" role="group" aria-label={name}>
              <span className="mc-line-label">
                <span className="mc-sound-kind">{name}</span>
                <IconButton
                  label={`${muted ? 'Unmute' : 'Mute'} ${name.toLowerCase()}`}
                  size="sm"
                  disabled={!editor.editable}
                  onClick={() => toggleMute(editor, cues)}
                >
                  {muted ? (
                    <VolumeX size={14} aria-hidden="true" />
                  ) : (
                    <Volume2 size={14} aria-hidden="true" />
                  )}
                </IconButton>
              </span>
              <div className="mc-line-track">
                {cues.map((cue) => {
                  const place = placeOf(cue, clip, mix);
                  return bar(cue, place ?? standIn(cue, clip)!, !place);
                })}
              </div>
            </div>
          );
        })}
        <div className="mc-over" aria-hidden="true">
          <div className="mc-line-track">
            {guide !== null && (
              <span className="mc-guide" style={{ left: percent(guide / total) }} />
            )}
            <span ref={head} className="mc-head" />
          </div>
        </div>
      </div>
    </ContextMenu>
  );
}

/** The sounds of a kind that have a place on the timeline. */
const shown = (clip: Clip, kind: string) =>
  clip.audio.filter((cue) => cue.kind === kind && standIn(cue, clip));

/** How many rows the sounds take. */
export const rowsOfSounds = (clip: Clip) =>
  KINDS.filter(([kind]) => shown(clip, kind).length).length;
