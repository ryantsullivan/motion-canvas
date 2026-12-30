// The fields with something typed in them that the clip does not have yet, so that the page never says
// that it is saved while it is not.
import { useEffect, useRef, useSyncExternalStore } from 'react';

const fields = new Set<object>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Whether a field has something that the clip does not have. */
export const isPending = () => fields.size > 0;
export const usePending = () => useSyncExternalStore(subscribe, isPending);

/** Say so for one field. */
export function useHolds(holds: boolean) {
  const field = useRef({});
  useEffect(() => {
    if (!holds) return;
    const { current } = field;
    fields.add(current);
    tell();
    return () => {
      fields.delete(current);
      tell();
    };
  }, [holds]);
}
