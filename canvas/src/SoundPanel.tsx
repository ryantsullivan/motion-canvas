// What a picked sound is, when it plays and how loud.
import {
  Button,
  IconButton,
  PropertyGroup,
  PropertyRow,
  Range,
  Select,
  Switch,
} from '@canvas/design';
import { timelineOf, type Track } from './clip';
import { NumberField } from './Fields';
import { useEditor } from './hooks';
import { Mic, Play, Trash2 } from './icons';
import { ms } from './json';
import { called } from './names';
import { EARLIEST, EFFECTS, MUSIC, endsOf, placeOf, soundName, trimmed, type Cue } from './sounds';
import { changeSound, playSound, removeSound } from './soundActions';
import { spans } from './timing';

const NOTES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEYS = ['major', 'minor'].flatMap((mode) =>
  NOTES.map((note): [string, string] => [`${note} ${mode}`, `${note} ${mode}`]),
);
const MOMENTS: [event: string, says: string, part: 'enter' | 'exit'][] = [
  ['enter', 'starts to arrive', 'enter'],
  ['landed', 'has arrived', 'enter'],
  ['exit', 'starts to leave', 'exit'],
  ['gone', 'has left', 'exit'],
];
/** The softest that the slider goes. Below it a sound is as good as muted. */
const SOFTEST = -24;
const LOUDEST = 12;

const loudness = (gain: number) =>
  gain === 0 ? 'Usual' : `${gain > 0 ? '+' : '−'}${Math.abs(gain)} dB`;

export function SoundPanel({ cue, onRecord }: { cue: Cue; onRecord?: () => void }) {
  const [editor, state] = useEditor();
  const { clip, mix, compiled } = state;
  const off = !editor.editable;
  const place = placeOf(cue, clip, mix);
  const problem = mix.problems.find((p) => p.cue === cue.id);
  const set = (fields: Partial<Cue>) => changeSound(editor, cue.id, fields);
  const recorded = cue.kind === 'narration' || cue.kind === 'media';
  const playing = spans(clip.scenes);

  /** Have it count from something else. It stays where it is, unless it is tied to an element. */
  const goWith = (scene: string | undefined, element?: string, event?: string) => {
    const from = playing.find((span) => span.scene.id === scene)?.start ?? 0;
    // A rise ends on the moment that it leads up to.
    const long = place?.length ?? cue.seconds ?? mix.lengths[cue.id];
    const early = cue.preset === 'rise' && long ? -long : undefined;
    const stays = ms((place?.start ?? from) - from);
    const at = element !== undefined ? early : stays >= EARLIEST ? stays || undefined : undefined;
    set({ scene, element, event: event === 'landed' ? undefined : event, at });
  };
  const tracks = cue.scene === undefined ? {} : (timelineOf(clip, cue.scene).tracks ?? {});
  const moments = Object.entries(tracks as Record<string, Track>).flatMap(([id, track]) => {
    const element = compiled[cue.scene!]?.elements.find((e) => e.id === id);
    return MOMENTS.filter(([, , part]) => track[part]).map(([event, says]): [string, string] => [
      `${id} ${event}`,
      `${called(element, id)} ${says}`,
    ]);
  });
  const fades = (
    <>
      <PropertyRow label="Fades in">
        <NumberField
          label="Fades in over"
          unit="s"
          step={0.1}
          min={0}
          max={60}
          value={cue.fadeIn ?? 0}
          disabled={off}
          onChange={(fadeIn) => set({ fadeIn: fadeIn || undefined })}
        />
      </PropertyRow>
      <PropertyRow label="Fades out">
        <NumberField
          label="Fades out over"
          unit="s"
          step={0.1}
          min={0}
          max={60}
          value={cue.fadeOut ?? (cue.kind === 'music' ? 2 : 0)}
          disabled={off}
          onChange={(fadeOut) =>
            set({ fadeOut: fadeOut || cue.kind === 'music' ? fadeOut : undefined })
          }
        />
      </PropertyRow>
    </>
  );
  return (
    <>
      <header className="mc-panel-head">
        <h2>{soundName(cue, clip)}</h2>
        <IconButton
          label="Play from this sound"
          shortcut="Shift-Space"
          size="sm"
          disabled={!place}
          onClick={() => playSound(editor)}
        >
          <Play size={16} aria-hidden="true" />
        </IconButton>
      </header>
      {problem && (
        <p className="mc-export-problem" role="status">
          {problem.message}
        </p>
      )}
      {!place && (
        <p className="mc-hint">
          It does not play, because the scene or the element it goes with is not in the clip.
        </p>
      )}
      <PropertyRow label="Heard">
        <Switch
          label="Heard"
          checked={!cue.muted}
          disabled={off}
          onChange={(heard) => set({ muted: heard ? undefined : true })}
        />
      </PropertyRow>
      <PropertyRow label="Volume">
        <span className="mc-volume">
          <Range
            label="Volume"
            min={SOFTEST}
            max={LOUDEST}
            step={1}
            value={Math.max(SOFTEST, cue.gain ?? 0)}
            aria-valuetext={loudness(cue.gain ?? 0)}
            disabled={off}
            // It shows at once, and is one step of undo when it is let go.
            onChange={(e) =>
              editor.drag({ audio: { [cue.id]: { gain: Number(e.target.value) || undefined } } })
            }
            onPointerUp={editor.dropSounds}
            onKeyUp={editor.dropSounds}
            onBlur={editor.dropSounds}
          />
          <span aria-hidden="true">{loudness(cue.gain ?? 0)}</span>
        </span>
      </PropertyRow>
      {cue.kind === 'music' && (
        <PropertyGroup label="Music">
          <PropertyRow label="Style">
            <Select
              label="Style"
              value={cue.preset ?? 'warm'}
              options={MUSIC}
              disabled={off}
              onChange={(preset) => set({ preset })}
            />
          </PropertyRow>
          <PropertyRow label="Speed">
            <Select
              label="Speed"
              value={cue.tempo === undefined ? '' : String(cue.tempo)}
              options={[
                ['', 'Of the style'],
                ...[...new Set([60, 75, 90, 105, 120, 140, 160, cue.tempo ?? 90])]
                  .sort((a, b) => a - b)
                  .map((beats): [string, string] => [String(beats), `${beats} beats a minute`]),
              ]}
              disabled={off}
              onChange={(tempo) => set({ tempo: tempo ? Number(tempo) : undefined })}
            />
          </PropertyRow>
          <PropertyRow label="Key">
            <Select
              label="Key"
              value={cue.key ?? ''}
              options={[['', 'Of the style'], ...KEYS]}
              disabled={off}
              onChange={(key) => set({ key: key || undefined })}
            />
          </PropertyRow>
          <div>
            <Button size="sm" disabled={off} onClick={() => set({ seed: (cue.seed ?? 0) + 1 })}>
              Another tune
            </Button>
          </div>
        </PropertyGroup>
      )}
      {cue.kind === 'effect' && (
        <PropertyRow label="Effect">
          <Select
            label="Effect"
            value={cue.preset ?? ''}
            options={EFFECTS}
            disabled={off}
            onChange={(preset) => set({ preset, seconds: undefined })}
          />
        </PropertyRow>
      )}
      {recorded && (
        <PropertyRow label="What it is">
          <Select
            label="What it is"
            value={cue.kind}
            options={[
              ['narration', 'Speech'],
              ['media', 'Music or a sound'],
            ]}
            disabled={off}
            onChange={(kind) => set({ kind, duck: undefined })}
          />
        </PropertyRow>
      )}
      <PropertyGroup label="When">
        <PropertyRow label="Goes with">
          <Select
            label="Goes with"
            value={cue.scene ?? ''}
            options={[
              ['', 'The clip'],
              ...playing.map(({ scene }): [string, string] => [scene.id, scene.name]),
            ]}
            disabled={off}
            onChange={(scene) => goWith(scene || undefined)}
          />
        </PropertyRow>
        {cue.scene !== undefined && (moments.length > 0 || cue.element !== undefined) && (
          <PropertyRow label="Counts from">
            <Select
              label="Counts from"
              value={cue.element === undefined ? '' : `${cue.element} ${cue.event ?? 'landed'}`}
              options={[['', 'Start of the scene'], ...moments]}
              disabled={off}
              onChange={(moment) => {
                const [element, event] = moment.split(' ');
                goWith(cue.scene, element || undefined, event);
              }}
            />
          </PropertyRow>
        )}
        <PropertyRow label="Starts after">
          <NumberField
            label="Starts after"
            unit="s"
            step={0.1}
            min={EARLIEST}
            max={3600}
            value={cue.at ?? 0}
            disabled={off}
            onChange={(at) => set({ at: at || undefined })}
          />
        </PropertyRow>
        {place && endsOf(cue).end && (
          <PropertyRow label="Lasts">
            <NumberField
              label="Lasts"
              unit="s"
              step={0.1}
              min={0.1}
              max={3600}
              value={place.length}
              disabled={off}
              onChange={(length) =>
                set(trimmed(cue, place, 'end', place.start + length, clip, mix))
              }
            />
          </PropertyRow>
        )}
        {cue.kind !== 'effect' && fades}
        {(cue.kind === 'music' || cue.kind === 'media') && (
          <PropertyRow label="Speech first">
            <Switch
              label="Goes down while someone speaks"
              checked={(cue.duck ?? (cue.kind === 'music' ? 12 : 0)) > 0}
              disabled={off}
              onChange={(down) => {
                const usual = down === (cue.kind === 'music');
                set({ duck: usual ? undefined : down ? 12 : 0 });
              }}
            />
          </PropertyRow>
        )}
      </PropertyGroup>
      <div className="mc-sound-actions">
        {cue.kind === 'narration' && (
          <Button size="sm" disabled={off || !onRecord} onClick={onRecord}>
            <Mic size={14} aria-hidden="true" />
            Record again
          </Button>
        )}
        <Button size="sm" disabled={off} onClick={() => removeSound(editor)}>
          <Trash2 size={14} aria-hidden="true" />
          Delete
        </Button>
      </div>
    </>
  );
}
