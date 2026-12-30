// The engine has every change, but cannot write it to the clip's files: clip.json has both sides of a git
// merge in it, say. "Saved" would be untrue then, so the page says so and offers a way out.
import { Button, ConnectionNotice } from '@canvas/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from './editor';
import { Sparkles } from './icons';
import { ask, at, Refused } from './studio';

export interface Unkept {
  why: string;
  /** What to ask Claude, when Claude can put it right. */
  ask: string | null;
  /** Whether the open clip can take the place of the damaged file. */
  over: boolean;
}

/** Long enough for the engine to have tried, which it does half a second after the last change. */
const TRIED = [1200, 3500];
const WHILE_WRONG = 3000;
const OTHERWISE = 10_000;

/** Why changes are not in the clip's files, or null. Asked after `changes` is another one, and now and then. */
export function useUnkept(editor: Editor, changes: unknown, on: boolean) {
  const [unkept, setUnkept] = useState<Unkept | null>(null);
  /** What Claude was asked about it, and whether that waits for a Claude that is not listening. */
  const request = useRef<string | null>(null);
  const [asked, setAsked] = useState<'asked' | 'away' | null>(null);
  const turn = useRef(0);
  const { path } = editor;
  const look = useCallback(async () => {
    const mine = ++turn.current;
    // A canvas that does not answer says so itself.
    const now = await fetch(at('unsaved', { path }), { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Unkept | null>) : undefined))
      .catch(() => undefined);
    if (now === undefined || mine !== turn.current) return;
    editor.unkept = now !== null;
    // It was put right before Claude heard of it, so there is nothing to ask any more.
    if (!now && request.current) {
      const id = request.current;
      request.current = null;
      setAsked(null);
      void ask('/api/home/ask/drop', { id, unlessGiven: true }).catch(() => null);
    }
    setUnkept((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
  }, [editor, path]);
  useEffect(() => {
    if (!on) return;
    const timers = TRIED.map((wait) => setTimeout(() => void look(), wait));
    return () => timers.forEach(clearTimeout);
  }, [changes, on, look]);
  const wrong = unkept !== null;
  useEffect(() => {
    if (!on) return;
    const seen = () => {
      if (document.visibilityState === 'visible') void look();
    };
    const timer = setInterval(seen, wrong ? WHILE_WRONG : OTHERWISE);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [on, wrong, look]);
  const claude = async (text: string, title: string) => {
    const file = { kind: 'motion', path, title };
    const { id } = await ask<{ id: string }>('/api/home/ask', { text, file });
    request.current = id;
    setAsked('asked');
    if (await waits(id)) setAsked('away');
  };
  return { unkept, look, asked, claude };
}

/** A clip that could not be opened since its file is damaged, with a way to have it put right. */
export function AskToRepair({ path }: { path: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const claude = async () => {
    setBusy(true);
    try {
      const text = `Please repair the clip in ${path}. Its file clip.json is damaged, so it does not open.`;
      const file = { kind: 'motion', path, title: path.split('/').at(-1) };
      const { id } = await ask<{ id: string }>('/api/home/ask', { text, file });
      setSaid(
        (await waits(id))
          ? 'The AI is not listening now. Your request is kept until it is.'
          : 'The AI has been asked. Open the clip again once it is repaired.',
      );
    } catch (e) {
      setWrong(e instanceof Refused ? e.message : 'That did not work. Try again.');
    }
    setBusy(false);
  };
  return said ? (
    <span>{said}</span>
  ) : (
    <>
      {wrong && <span>{wrong}</span>}
      <Button size="sm" disabled={busy} onClick={() => void claude()}>
        <Sparkles size={14} aria-hidden="true" className="dc-clay" />
        Ask AI to repair it
      </Button>
    </>
  );
}

/** Whether what was asked waits for a Claude that is not listening. */
async function waits(id: string): Promise<boolean> {
  // It was asked all the same when this is not known.
  const { asks } = await ask<{ asks: { id: string; state: string }[] }>('/api/home/asks').catch(
    () => ({ asks: [] }),
  );
  const stands = asks.find((one) => one.id === id)?.state;
  return stands === 'away' || stands === 'left';
}

export function UnkeptNotice({
  editor,
  unkept,
  title,
  look,
  asked,
  claude,
}: {
  editor: Editor;
  unkept: Unkept;
  title: string;
  look: () => Promise<void>;
  asked: 'asked' | 'away' | null;
  claude: (text: string, title: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((e: unknown) =>
      editor.say(e instanceof Refused ? e.message : 'That did not work. Try again.'),
    );
    await look();
    setBusy(false);
  };
  const over = async () => {
    const { kept } = await ask<{ kept: string | null }>(at('unsaved'), { path: editor.path });
    editor.say(kept ? `Saved. The damaged file is kept as ${kept}.` : 'Saved.');
  };
  return (
    <ConnectionNotice tone="offline">
      <span className="mc-unkept">
        <span>
          <strong>Your changes are not being saved.</strong> {unkept.why}{' '}
          {asked === 'away'
            ? 'The AI is not listening now. Your request is kept until it is, so keep this page open.'
            : asked
              ? 'The AI has been asked to repair it. Keep this page open until then.'
              : 'Keep this page open until that is put right.'}
        </span>
        {((unkept.ask && !asked) || unkept.over) && (
          <span className="mc-unkept-ways">
            {unkept.ask && !asked && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void run(() => claude(unkept.ask!, title))}
              >
                <Sparkles size={14} aria-hidden="true" className="dc-clay" />
                Ask AI to repair it
              </Button>
            )}
            {unkept.over && (
              <Button size="sm" disabled={busy} onClick={() => void run(over)}>
                Save this clip over it
              </Button>
            )}
          </span>
        )}
      </span>
    </ConnectionNotice>
  );
}
