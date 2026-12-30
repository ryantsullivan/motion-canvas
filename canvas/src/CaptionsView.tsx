import { useEffect, useRef } from 'react';
import {
  Button,
  ColorField,
  IconButton,
  Menu,
  MenuItem,
  PropertyGroup,
  PropertyRow,
  Select,
} from '@canvas/design';
import {
  addCue,
  changeCue,
  chooseCaptions,
  cuesIn,
  looksRight,
  removeCue,
  timeCue,
} from './captioning';
import { languageName, type Caption } from './captions';
import { setCaptions, type CaptionLook } from './clip';
import { NumberField, WordsField } from './Fields';
import { useEditor } from './hooks';
import { AudioLines, Check, MoreHorizontal, Plus, Trash2 } from './icons';
import { kitColors } from './looks';
import { canHear } from './speech';
import { captionsUrl } from './studio';
import { clock } from './timing';

/** The languages offered beside those that the clip has. */
const OFFERED = [
  ...['en', 'es', 'fr', 'de', 'pt-BR', 'it', 'nl', 'pl', 'sv', 'tr'],
  ...['ja', 'ko', 'zh-Hans', 'hi', 'id'],
];

/** Save a file from the canvas, as a link in the page would. */
function save(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

/** One caption: its words, from when to when, and whether someone has checked it. */
function OneCue({ scene, cue, index }: { scene: string; cue: Caption; index: number }) {
  const [editor, state] = useEditor();
  const { clip } = state;
  const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 1;
  const off = !editor.editable;
  const here = scene === state.scene;
  const on = here && state.cue === index;
  const ref = useRef<HTMLLIElement>(null);
  const empty = cue.text === '';
  useEffect(() => {
    if (!on) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    // A new one waits for its words.
    if (empty) ref.current?.querySelector('textarea')?.focus();
    // Only when it is picked, not as its words change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  // Claude can change the captions while someone types in one. What they type is for the one they saw
  // when they began.
  const begun = useRef<Caption | null>(null);
  const meant = () => {
    const was = begun.current ?? cue;
    begun.current = null;
    return was;
  };
  const says = `Caption ${index + 1}`;
  return (
    <li
      ref={ref}
      className="mc-caption"
      data-on={on || undefined}
      data-check={cue.check || undefined}
      onInput={() => (begun.current ??= cue)}
      onBlur={() => (begun.current = null)}
      onKeyDown={(e) => {
        // These end what was typed, also when nothing came of it.
        const ends = e.key === 'Enter' && e.target instanceof HTMLInputElement;
        if (ends || e.key === 'Escape') begun.current = null;
      }}
    >
      <WordsField
        label={says}
        long
        value={cue.text}
        placeholder="What is said"
        disabled={off}
        onChange={(typed) => {
          const was = begun.current ?? cue;
          const text = typed.trim();
          changeCue(editor, scene, was, { text });
          // They can go on typing after a pause, in the same caption.
          begun.current = { ...was, text, check: undefined };
        }}
      />
      <div className="mc-caption-times">
        <NumberField
          label={`${says}: starts at`}
          unit="s"
          step={0.1}
          min={0}
          max={length}
          value={cue.at}
          disabled={off}
          onChange={(at) => timeCue(editor, scene, meant(), 'start', at)}
        />
        <NumberField
          label={`${says}: ends at`}
          unit="s"
          step={0.1}
          min={0}
          max={length}
          value={cue.until}
          disabled={off}
          onChange={(until) => timeCue(editor, scene, meant(), 'end', until)}
        />
        <IconButton
          label={`Delete caption ${index + 1}`}
          size="sm"
          disabled={off}
          onClick={() => removeCue(editor, scene, cue)}
        >
          <Trash2 size={14} aria-hidden="true" />
        </IconButton>
      </div>
      {cue.check && (
        <div className="mc-caption-check">
          <span>Not checked yet</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={off}
            aria-label={`Caption ${index + 1} looks right`}
            onClick={() => looksRight(editor, scene, cue)}
          >
            <Check size={14} aria-hidden="true" />
            Looks right
          </Button>
        </div>
      )}
    </li>
  );
}

const SIZES: [string, string][] = [
  ['small', 'Small'],
  ['normal', 'Normal'],
  ['large', 'Large'],
];
const PLACES: [string, string][] = [
  ['bottom', 'At the bottom'],
  ['middle', 'In the middle'],
  ['top', 'At the top'],
];

const BEHIND: [string, string][] = [
  ['outline', 'An outline'],
  ['band', 'A band'],
  ['none', 'Nothing'],
];

/** How all captions of the clip look. */
function CaptionLooks() {
  const [editor, { clip, kit }] = useEditor();
  const look = clip.captionLook;
  const off = !editor.editable;
  const set = (fields: CaptionLook) => editor.setClip({ captionLook: { ...look, ...fields } });
  const colors = kitColors(kit).flatMap(({ name, color }) =>
    /^#[\da-f]{6}$/i.test(color ?? '') && color!.toLowerCase() !== '#ffffff'
      ? [{ name, value: color!, color }]
      : [],
  );
  return (
    <>
      <PropertyRow label="Size">
        <Select
          label="Size of all captions"
          value={look.size ?? 'normal'}
          options={SIZES}
          disabled={off}
          onChange={(size) => set({ size: size as CaptionLook['size'] })}
        />
      </PropertyRow>
      <PropertyRow label="Place">
        <Select
          label="Place of all captions"
          value={look.place ?? 'bottom'}
          options={PLACES}
          disabled={off}
          onChange={(place) => set({ place: place as CaptionLook['place'] })}
        />
      </PropertyRow>
      <PropertyRow label="Color">
        <ColorField
          label="Color of all captions"
          value={look.color ?? '#ffffff'}
          options={[{ name: 'White', value: '#ffffff', color: '#ffffff' }, ...colors]}
          other
          disabled={off}
          onChange={(color) => set({ color })}
        />
      </PropertyRow>
      <PropertyRow label="Behind">
        <Select
          label="Behind all captions"
          value={look.behind ?? 'outline'}
          options={BEHIND}
          disabled={off}
          onChange={(behind) => set({ behind: behind as CaptionLook['behind'] })}
        />
      </PropertyRow>
    </>
  );
}

/** The captions of a scene, to type, check, bring in and save. In the script only the captions themselves. */
export function SceneCaptions({ scene, plain = false }: { scene: string; plain?: boolean }) {
  const [editor, state] = useEditor();
  const { clip, language, captionsShow } = state;
  const cues = cuesIn(state, scene);
  const languages = Object.keys(clip.captions).sort();
  const off = !editor.editable;
  const open = cues.filter((cue) => cue.check).length;
  const any = Object.values(clip.captions).some((all) => all?.length);
  const others = OFFERED.filter((code) => !languages.includes(code));
  const name = (kind: string) =>
    `${editor.path.split('/').at(-1)}${languages.length > 1 ? `.${language}` : ''}.${kind}`;
  const add = (
    <Button size="sm" disabled={off} onClick={() => addCue(editor, scene)}>
      <Plus size={14} aria-hidden="true" />
      Add a caption
    </Button>
  );
  if (plain && !cues.length) return add;
  return (
    <PropertyGroup label="Captions">
      {!plain && languages.length > 0 && (
        <PropertyRow label="Language">
          <Select
            label="Language of the captions"
            value={language}
            options={[
              ...languages.map((code): [string, string] => [code, languageName(code)]),
              ...others.map((code): [string, string] => [code, `Add ${languageName(code)}`]),
            ]}
            disabled={off}
            onChange={(to) => {
              if (!languages.includes(to)) editor.change((doc) => setCaptions(doc, to, []));
              editor.showCaptions({ language: to });
            }}
          />
        </PropertyRow>
      )}
      {open > 1 && (
        <div className="mc-caption-check">
          <span>{open} to check</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={off}
            onClick={() => looksRight(editor, scene)}
          >
            <Check size={14} aria-hidden="true" />
            All look right
          </Button>
        </div>
      )}
      {!plain && any && <CaptionLooks />}
      {cues.length > 0 ? (
        <ol className="mc-captions" aria-label="Captions of this scene">
          {cues.map((cue, index) => (
            <OneCue key={index} scene={scene} cue={cue} index={index} />
          ))}
        </ol>
      ) : (
        <p className="mc-hint">
          {any
            ? 'This scene has no captions.'
            : 'Type them, bring in an SRT or VTT file, or ask the AI in the chat to write them.'}
        </p>
      )}
      <div className="mc-row-of-buttons">
        {add}
        {!plain && !cues.length && canHear(state, scene) && (
          <Button
            size="sm"
            disabled={off}
            onClick={() => void editor.speech.start({ kind: 'captions', scene })}
          >
            <AudioLines size={14} aria-hidden="true" />
            Write what is said
          </Button>
        )}
        {!plain && (
          <Menu
            align="end"
            label="More for captions"
            trigger={
              <IconButton label="More for captions" size="sm">
                <MoreHorizontal size={16} aria-hidden="true" />
              </IconButton>
            }
          >
            <MenuItem
              disabled={off || !canHear(state, scene)}
              onSelect={() => void editor.speech.start({ kind: 'captions', scene })}
            >
              Write what is said
            </MenuItem>
            <MenuItem disabled={off} onSelect={() => chooseCaptions(editor)}>
              Bring in an SRT or VTT file
            </MenuItem>
            {(['srt', 'vtt'] as const).map((kind) => (
              <MenuItem
                key={kind}
                disabled={!any}
                onSelect={() => save(captionsUrl(editor.path, language, kind), name(kind))}
              >
                Save as {kind.toUpperCase()}
              </MenuItem>
            ))}
            <MenuItem onSelect={() => editor.showCaptions({ captionsShow: !captionsShow })}>
              {captionsShow ? 'Hide them in the preview' : 'Show them in the preview'}
            </MenuItem>
          </Menu>
        )}
      </div>
    </PropertyGroup>
  );
}

/** What a caption is called where there is only room for a few words. */
export const cueName = (cue: Caption) => `${cue.text || 'Empty caption'}, ${clock(cue.at)}`;
