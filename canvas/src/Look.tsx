// How what is picked looks and where it is, as rows of the panel on the right.
import { Button, ColorField, IconButton, PropertyGroup, PropertyRow, Select } from '@canvas/design';
import { NumberField } from './Fields';
import { useEditor } from './hooks';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  BringToFront,
  SendToBack,
} from './icons';
import {
  NONE,
  alignWords,
  areaOf,
  colorOf,
  kitColors,
  lineUp,
  lookedAt,
  onItsWay,
  orderTo,
  paint,
  placeAt,
  reorder,
  setLook,
  setSize,
  sizeOf,
  sizing,
  workedOut,
} from './looks';
import { turn, turnOf } from './changing';
import { numberOf } from './placing';
import type { Drawn } from './protocol';

function common<T>(all: T[]): T | undefined {
  return all.every((one) => one === all[0]) ? all[0] : undefined;
}

const WEIGHTS: [string, string][] = [
  ['300', 'Light'],
  ['400', 'Regular'],
  ['500', 'Medium'],
  ['600', 'Semibold'],
  ['700', 'Bold'],
  ['800', 'Extra bold'],
];
const ALIGNS = [
  ['start', 'Align left', AlignLeft],
  ['middle', 'Center', AlignCenter],
  ['end', 'Align right', AlignRight],
] as const;

const LINES_UP = [
  ['left', 'Line up the left sides', AlignStartVertical],
  ['center', 'Line up the centers', AlignCenterVertical],
  ['right', 'Line up the right sides', AlignEndVertical],
  ['across', 'Same room between, across', AlignHorizontalSpaceBetween],
  ['top', 'Line up the tops', AlignStartHorizontal],
  ['middle', 'Line up the middles', AlignCenterHorizontal],
  ['bottom', 'Line up the bottoms', AlignEndHorizontal],
  ['down', 'Same room between, down', AlignVerticalSpaceBetween],
] as const;

/** The color of all that is picked, or what stands in for it when the code decides. */
export function ColorOf({ name, label }: { name: 'fill' | 'stroke'; label: string }) {
  const [editor, state] = useEditor();
  const looked = lookedAt(editor, state);
  if (!looked) return null;
  const { kind, all } = looked;
  const colors = kitColors(state.kit);
  // Text without a color would be gone.
  const options = kind === 'shape' ? [...colors, NONE] : colors;
  const drawn = (id: string) => state.drawn.find((d) => d.id === id);
  return (
    <ColorField
      label={label}
      value={common(all.map((element) => colorOf(element, drawn(element.id), name, options)))}
      options={options}
      other
      disabled={!editor.editable || all.some((element) => workedOut(element, name))}
      onChange={(to) => paint(editor, name, to)}
    />
  );
}

/** Colors, letters and outlines. */
export function LookGroup() {
  const [editor, state] = useEditor();
  const looked = lookedAt(editor, state);
  if (!looked) return null;
  const { kind, all } = looked;
  const off = (name: string) => !editor.editable || all.some((element) => workedOut(element, name));
  const drawn = all.map(({ id }) => state.drawn.find((d) => d.id === id));
  const as = <T,>(read: (one: Drawn) => T) =>
    drawn.every((one) => one !== undefined) ? common(drawn.map((one) => read(one!))) : undefined;
  const outlined = as((d) => d.stroke) !== 'none';
  const align = as((d) => d.align);
  const rects = all.every(({ name }) => name === 'rect');
  const fromCode = ['fill', 'stroke', 'fontSize', 'fontWeight'].some((name) =>
    all.some((element) => workedOut(element, name)),
  );
  return (
    <PropertyGroup label="Look">
      {kind !== 'line' && (
        <PropertyRow label={kind === 'text' ? 'Color' : 'Fill'}>
          <ColorOf name="fill" label={kind === 'text' ? 'Color' : 'Fill'} />
        </PropertyRow>
      )}
      {kind === 'text' && (
        <>
          <PropertyRow label="Text size">
            <NumberField
              label="Size of the letters"
              unit="px"
              step={2}
              min={1}
              max={2000}
              value={common(all.map((element, i) => sizeOf(element, drawn[i])))}
              disabled={off('fontSize')}
              onChange={(size) => void setSize(editor, size)}
            />
          </PropertyRow>
          <PropertyRow label="Weight">
            <Select
              label="Weight of the letters"
              value={String(as((d) => d.fontWeight) ?? 'mixed')}
              options={WEIGHTS}
              disabled={off('fontWeight')}
              onChange={(weight) => setLook(editor, 'fontWeight', Number(weight))}
            />
          </PropertyRow>
          <PropertyRow label="Align">
            <span className="mc-choices" role="group" aria-label="Align">
              {ALIGNS.map(([value, label, Icon]) => (
                <IconButton
                  key={value}
                  label={label}
                  size="sm"
                  pressed={align === value}
                  disabled={off('textAnchor')}
                  onClick={() => alignWords(editor, value)}
                >
                  <Icon size={16} aria-hidden="true" />
                </IconButton>
              ))}
            </span>
          </PropertyRow>
        </>
      )}
      {kind !== 'text' && (
        <>
          <PropertyRow label={kind === 'line' ? 'Color' : 'Outline'}>
            <ColorOf name="stroke" label={kind === 'line' ? 'Color' : 'Outline'} />
          </PropertyRow>
          {outlined && (
            <PropertyRow label="Thickness">
              <NumberField
                label={kind === 'line' ? 'Thickness' : 'Thickness of the outline'}
                unit="px"
                min={0}
                max={500}
                value={as((d) => d.strokeWidth)}
                disabled={off('strokeWidth')}
                onChange={(width) => setLook(editor, 'strokeWidth', width)}
              />
            </PropertyRow>
          )}
          {rects && (
            <PropertyRow label="Corners">
              <NumberField
                label="Roundness of the corners"
                unit="px"
                step={2}
                min={0}
                max={2000}
                value={common(all.map((element) => numberOf(element, 'rx')))}
                disabled={off('rx')}
                onChange={(radius) => setLook(editor, 'rx', radius)}
              />
            </PropertyRow>
          )}
        </>
      )}
      <PropertyRow label="Opacity">
        <NumberField
          label="Opacity"
          unit="%"
          step={5}
          min={0}
          max={100}
          value={common(all.map((element) => (numberOf(element, 'opacity', 1) ?? 1) * 100))}
          disabled={off('opacity')}
          onChange={(percent) => setLook(editor, 'opacity', percent === 100 ? null : percent / 100)}
        />
      </PropertyRow>
      {fromCode && (
        <p className="mc-hint">
          The scene works out some of this by itself. Ask the AI to change what is dimmed.
        </p>
      )}
    </PropertyGroup>
  );
}

/** Where it is, how large, and in front of what. */
export function ArrangeGroup() {
  const [editor, state] = useEditor();
  const area = areaOf(editor, state);
  const coming = onItsWay(editor, state);
  const off = !editor.editable || state.playing || (!area && !coming);
  const sized = sizing(editor, state);
  // Before it shows at all, only its size at rest can say whether it can have another.
  const unseen = coming && state.elements.length === 1 && !state.drawn.length;
  const number = (label: string, of: 'x' | 'y' | 'width' | 'height') => (
    <NumberField
      label={label}
      unit="px"
      step={1}
      min={of === 'width' || of === 'height' ? 1 : undefined}
      placeholder={coming ? '–' : ''}
      // How large it is halfway is not a number that anyone means.
      value={area && !coming ? Math.round(area[of]) : undefined}
      disabled={off || ((of === 'width' || of === 'height') && !sized && !unseen)}
      onChange={(to) => void placeAt(editor, { [of]: to })}
    />
  );
  const one = state.elements.length === 1;
  return (
    <PropertyGroup label="Place">
      <PropertyRow label="Position">
        <span className="mc-pair">
          {number('From the left', 'x')}
          {number('From the top', 'y')}
        </span>
      </PropertyRow>
      <PropertyRow label="Size">
        <span className="mc-pair">
          {number('Width', 'width')}
          {number('Height', 'height')}
        </span>
      </PropertyRow>
      <PropertyRow label="Turn">
        <NumberField
          label="Turn"
          unit="°"
          step={5}
          placeholder={
            state.elements.every((id) => turnOf(editor.trackOf(id)) !== undefined)
              ? 'Mixed'
              : 'Changes'
          }
          value={common(state.elements.map((id) => turnOf(editor.trackOf(id))))}
          disabled={
            !editor.editable ||
            state.elements.some((id) => turnOf(editor.trackOf(id)) === undefined)
          }
          onChange={(degrees) => turn(editor, degrees)}
        />
      </PropertyRow>
      {coming && (
        <p className="mc-hint">
          {state.elements.length > 1 ? 'Some of these are' : 'It is'} still arriving or leaving at
          this time.{' '}
          <Button size="sm" onClick={() => void editor.atRest()}>
            Show where {state.elements.length > 1 ? 'they come' : 'it comes'} to rest
          </Button>
        </p>
      )}
      {state.elements.length > 1 && (
        <PropertyRow label="Line up">
          <span className="mc-choices mc-lines" role="group" aria-label="Line up">
            {LINES_UP.map(([to, label, Icon]) => (
              <IconButton
                key={to}
                label={label}
                size="sm"
                disabled={off || ((to === 'across' || to === 'down') && state.elements.length < 3)}
                onClick={() => void lineUp(editor, to)}
              >
                <Icon size={16} aria-hidden="true" />
              </IconButton>
            ))}
          </span>
        </PropertyRow>
      )}
      {one && (
        <PropertyRow label="Order">
          <span className="mc-choices">
            <IconButton
              label="Bring to front"
              shortcut="Mod-Alt-]"
              size="sm"
              disabled={off || !orderTo(editor, state, 'front')}
              onClick={() => reorder(editor, 'front')}
            >
              <BringToFront size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Send to back"
              shortcut="Mod-Alt-["
              size="sm"
              disabled={off || !orderTo(editor, state, 'back')}
              onClick={() => reorder(editor, 'back')}
            >
              <SendToBack size={16} aria-hidden="true" />
            </IconButton>
          </span>
        </PropertyRow>
      )}
    </PropertyGroup>
  );
}
