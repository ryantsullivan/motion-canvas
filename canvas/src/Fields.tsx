import { useEffect, useRef, useState } from 'react';
import { sendsWords, TextArea } from '@canvas/design';
import { useHolds } from './pending';

interface Common {
  label: string;
  disabled?: boolean;
}

/** What is typed in a field and not taken yet. */
function useTyped(off: boolean | undefined, take: (text: string) => void) {
  const [typed, setTyped] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  /** Escape gives the field back as it was. */
  const given = useRef(false);
  const leave = () => {
    if (typed !== null && !given.current) take(typed);
    given.current = false;
    setTyped(null);
    setFocused(false);
  };
  // The connection can go while someone is in the field. Disabling it then would take what they typed, and
  // the keys, and their next letters would be shortcuts.
  const blocked = { disabled: off && !focused, readOnly: off && typed === null };
  return { typed, setTyped, leave, enter: () => setFocused(true), given, blocked };
}

/** A number that is typed or stepped with the arrow keys, with its unit. Leaving it takes it. */
export function NumberField({
  label,
  value,
  unit,
  step = 1,
  min = -Infinity,
  max = Infinity,
  placeholder = 'Mixed',
  disabled,
  onChange,
  onClear,
}: Common & {
  /** Undefined when the things it is about differ. */
  value: number | undefined;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  /** What shows where there is no value. */
  placeholder?: string;
  onChange: (value: number) => void;
  /** It can be without a value. */
  onClear?: () => void;
}) {
  const shown = value === undefined ? '' : String(Math.round(value * 1000) / 1000);
  const take = (text: string) => {
    if (!text.trim() && value !== undefined) onClear?.();
    // A comma is how many people write a decimal.
    const number = Number.parseFloat(text.replace(',', '.'));
    if (!Number.isFinite(number)) return;
    const next = Math.round(Math.min(max, Math.max(min, number)) * 1000) / 1000;
    if (next !== value) onChange(next);
  };
  const { typed, setTyped, leave, enter, given, blocked } = useTyped(disabled, take);
  useHolds(typed !== null && typed !== shown);
  return (
    <span className="mc-number" data-disabled={disabled || undefined}>
      <input
        className="dc-field"
        inputMode="decimal"
        aria-label={unit ? `${label}, ${UNITS[unit] ?? unit}` : label}
        {...blocked}
        placeholder={value === undefined ? placeholder : undefined}
        value={typed ?? shown}
        data-typed={typed !== null}
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => {
          enter();
          e.target.select();
        }}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && !e.altKey) {
            leave();
            enter();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            given.current = true;
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            // From several values, or from one that is not known, there is no step.
            if (disabled || (value === undefined && typed === null && !onClear)) return;
            const from = typed === null ? value : Number.parseFloat(typed.replace(',', '.'));
            const by = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            take(String((Number.isFinite(from) ? from! : 0) + by));
            setTyped(null);
          }
        }}
      />
      {unit && <span aria-hidden="true">{unit}</span>}
    </span>
  );
}

const UNITS: Record<string, string> = {
  s: 'seconds',
  px: 'pixels',
  '%': 'percent',
  '°': 'degrees',
};

/** The longest that words wait to be taken while someone types without a pause. */
const LONGEST = 2000;

/** Words that are taken at each pause while they are typed, and when the field is left. */
export function WordsField({
  label,
  value,
  placeholder,
  disabled,
  long,
  snug,
  prose,
  whole,
  needed,
  start,
  onChange,
  onType,
  onClose,
}: Common & {
  value: string;
  placeholder?: string;
  /** Several lines, as for what is said. */
  long?: boolean;
  /** As high as its words. */
  snug?: boolean;
  /** Text of any length: Enter starts a new line. */
  prose?: boolean;
  /** Half of it means nothing, as in a cell of a table, so it is taken only when the field is left. */
  whole?: boolean;
  /** It cannot be empty, so what it had comes back when it is left without a word. */
  needed?: boolean;
  /** Takes the keys at once, with everything picked. */
  start?: boolean;
  onChange?: (value: string) => void;
  /** Hears of every letter, and keeps the words itself. Escape then only leaves the field. */
  onType?: (value: string) => void;
  /** The person is done with it. */
  onClose?: () => void;
}) {
  const [taken, setTaken] = useState<string | null>(null);
  const says = (text: string) => !needed || text.trim() !== '';
  const { typed, setTyped, leave, enter, given, blocked } = useTyped(disabled, (text) => {
    // What was taken at a pause is not taken again, since Claude can have changed it after that.
    if (text !== taken && text !== value && says(text)) onChange?.(text);
  });
  useHolds(!onType && typed !== null && typed !== taken && typed !== value);
  /** What the field had when the person came to it. */
  const before = useRef(value);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** When the first letter was typed that is not taken yet. */
  const since = useRef<number | null>(null);
  /** Takes at once what waits for a pause. */
  const waits = useRef<(() => void) | null>(null);
  const take = (text: string) => {
    since.current = null;
    waits.current = null;
    setTaken(text);
    if (says(text)) onChange?.(text);
  };
  // Another view can take the place of the field before the pause.
  useEffect(
    () => () => {
      clearTimeout(pause.current);
      waits.current?.();
    },
    [],
  );
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => {
    if (start) ref.current?.select();
  }, [start]);
  const same = {
    ref,
    'aria-label': label,
    className: long || prose ? 'dc-field mc-long' : 'dc-field',
    ...blocked,
    placeholder,
    value: typed ?? value,
    'data-typed': typed !== null,
    onChange: ({ target: { value: text } }: { target: { value: string } }) => {
      setTyped(text);
      clearTimeout(pause.current);
      onType?.(text);
      if (whole || onType) return;
      waits.current = () => take(text);
      since.current ??= performance.now();
      const left = since.current + LONGEST - performance.now();
      pause.current = setTimeout(() => take(text), Math.max(0, Math.min(300, left)));
    },
    onFocus: () => {
      before.current = value;
      enter();
    },
    onBlur: () => {
      clearTimeout(pause.current);
      since.current = null;
      waits.current = null;
      // It is given back as it was, also when a part was taken at a pause.
      const back = given.current || (typed !== null && !says(typed));
      if (back && taken !== null) onChange?.(before.current);
      setTaken(null);
      leave();
      onClose?.();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing) return;
      // With Alt too, it is the key that accepts a suggestion.
      const plain = !e.altKey && !(long && e.shiftKey);
      if (e.key === 'Enter' && (prose ? sendsWords(e.nativeEvent) : plain)) {
        e.preventDefault();
        e.currentTarget.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        given.current = !prose && !long && !onType;
        e.currentTarget.blur();
      }
    },
  };
  return long || prose ? (
    <TextArea rows={snug ? 1 : prose ? 2 : 3} data-snug={snug || undefined} {...same} />
  ) : (
    <input {...same} />
  );
}
