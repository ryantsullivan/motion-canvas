// Small hooks the parts of the page share.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import type { Editor, State } from './editor';
import type { Review, ReviewState } from './review/review';

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): [Editor, State] {
  const editor = useContext(EditorContext)!;
  return [editor, useSyncExternalStore(editor.subscribe, editor.getState)];
}

export function useReview(): [Review, ReviewState] {
  const { review } = useContext(EditorContext)!;
  return [review, useSyncExternalStore(review.subscribe, review.getState)];
}

/** Follow the playhead without drawing the page again. `show` gets the seconds in the scene. */
export function useTime<T extends Element>(
  show: (element: T, at: number) => void,
): RefObject<T | null> {
  const editor = useContext(EditorContext)!;
  const ref = useRef<T>(null);
  const latest = useRef(show);
  latest.current = show;
  useEffect(
    () => editor.onTime((at) => void (ref.current && latest.current(ref.current, at))),
    [editor],
  );
  // What it is worked out from can change with the page too.
  useEffect(() => void (ref.current && show(ref.current, editor.time)));
  return ref;
}

/** Scroll the list to the scene when it is another one, unless the person is pressing it. */
export function useInSight(list: RefObject<HTMLElement | null>, scene: string | null) {
  useEffect(() => {
    const row = list.current?.querySelector(`[data-scene="${scene}"]`);
    if (!row?.matches(':hover')) row?.scrollIntoView({ block: 'nearest' });
  }, [list, scene]);
}

/**
 * Keep the keyboard on the page when what had it goes away, such as a dialog that closes or a comment that
 * is sent: the part of the page it was in gets the keys, or else the scene.
 */
export function useKeepsKeys() {
  useEffect(() => {
    let last: { element: Element; region: HTMLElement | null } | null = null;
    const hear = ({ target }: FocusEvent) => {
      if (!(target instanceof Element)) return;
      last = { element: target, region: target.closest<HTMLElement>('[data-region]') };
    };
    const look = () => {
      if (!last || last.element.isConnected || document.activeElement !== document.body) return;
      const { region } = last;
      last = null;
      const within = region?.isConnected
        ? (region.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ?? region)
        : null;
      const to =
        within ?? document.getElementById('mc-frame') ?? document.getElementById('mc-main');
      to?.focus({ preventScroll: true });
    };
    let soon: ReturnType<typeof setTimeout>;
    // What takes something away often gives the keys to something else right after.
    const watch = new MutationObserver(() => {
      if (!last || last.element.isConnected) return;
      clearTimeout(soon);
      soon = setTimeout(look, 50);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    addEventListener('focusin', hear);
    return () => {
      clearTimeout(soon);
      watch.disconnect();
      removeEventListener('focusin', hear);
    };
  }, []);
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const hear = () => setOn(list.matches);
    hear();
    list.addEventListener('change', hear);
    return () => list.removeEventListener('change', hear);
  }, [query]);
  return on;
}

/** A number that the browser keeps, or null while the person has not chosen one. */
export function useKeptNumber(name: string): [number | null, (to: number | null) => void] {
  const [value, setValue] = useState(() => {
    try {
      return Number(localStorage.getItem(name)) || null;
    } catch {
      return null;
    }
  });
  return [
    value,
    (to) => {
      setValue(to);
      try {
        if (to === null) localStorage.removeItem(name);
        else localStorage.setItem(name, String(to));
      } catch {
        // It still holds until the page closes.
      }
    },
  ];
}

/** A setting this browser remembers. It is only a convenience, so a full or blocked store is fine. */
export function useKept(name: string, start: boolean): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return (localStorage.getItem(name) ?? String(start)) === 'true';
    } catch {
      return start;
    }
  });
  return [
    on,
    (now) => {
      setOn(now);
      try {
        localStorage.setItem(name, String(now));
      } catch {
        // It still holds until the page closes.
      }
    },
  ];
}
