import { useEffect, useRef } from 'react';
import type { FromFrame, ToFrame } from './protocol';
import { FRAME } from './studio';

/** Whoever says what a frame shows. */
export interface Host {
  /** The frame is there. `post` tells it something. Answers with how to let go of it. */
  attach(post: (message: ToFrame) => void): () => void;
  heard(message: FromFrame): void;
}

/**
 * The scenes' running code, in a frame that cannot reach the page: sandboxed without an origin, so the
 * two talk only over a port.
 */
export function Frame({ host, title }: { host: Host; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const frame = ref.current!;
    let port: MessagePort | undefined;
    let detach: (() => void) | undefined;
    // Only the first word counts: it is said before any scene's code runs.
    const hear = (e: MessageEvent<FromFrame>) => {
      if (port || e.source !== frame.contentWindow || !e.ports[0]) return;
      const mine = (port = e.ports[0]);
      mine.onmessage = (e: MessageEvent<FromFrame>) => {
        // The keys come back to the canvas once the words are typed.
        if (e.data.type === 'typed' && document.activeElement === frame)
          document.getElementById('mc-frame')?.focus();
        // Not sooner: a key that comes before the field is there would be lost in the frame.
        if (e.data.type === 'field') {
          frame.focus();
          mine.postMessage({ type: 'keys' } satisfies ToFrame);
        }
        host.heard(e.data);
      };
      detach = host.attach((message) => mine.postMessage(message));
    };
    addEventListener('message', hear);
    // Only now, so the frame's first word is heard.
    frame.src = FRAME;
    return () => {
      detach?.();
      port?.close();
      removeEventListener('message', hear);
    };
  }, [host]);
  return (
    <iframe
      ref={ref}
      className="mc-frame-page"
      title={title}
      sandbox="allow-scripts"
      tabIndex={-1}
    />
  );
}
