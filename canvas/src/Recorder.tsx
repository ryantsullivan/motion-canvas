// Speaking the narration: the script scrolls while the person reads it, and each scene gets its part of
// the take. It has the place of the timeline while it is open.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconButton, Select, Switch } from '@canvas/design';
import { setScene, type Scene } from './clip';
import { useEditor } from './hooks';
import { AudioLines, Mic, Play, Square, X } from './icons';
import { Microphone, whyNot } from './microphone';
import { addRecording } from './soundActions';
import { addCues, removeCues, saidIn } from './sounds';
import * as studio from './studio';
import { cutTake, replacedBy, type Mark } from './takes';
import { clock, spans } from './timing';

/** How fast people read aloud, in words a second. */
const PACE = 2.4;
/** How far a take may go. The mixer reads no more. */
const LONGEST = 19 * 60;

type Step =
  | { at: 'ready' }
  | { at: 'counting'; left: number }
  | { at: 'recording' }
  | { at: 'saving' }
  /** It could not be saved, and is kept here until it is. */
  | { at: 'unsaved'; file: File }
  | { at: 'done'; scenes: string[]; longer: number };

const countOf = (words: string) => words.split(/\s+/).filter(Boolean).length;

export function Recorder({
  start,
  onClose,
}: {
  /** What to record at first. */
  start: 'clip' | 'scene';
  onClose: () => void;
}) {
  const [editor, state] = useEditor();
  const { clip } = state;
  const playing = spans(clip.scenes).map((span) => span.scene);
  const [first] = playing;
  const here = playing.find((scene) => scene.id === state.scene) ?? first;
  const [what, setWhat] = useState<string>(start);
  const [pace, setPace] = useState('own');
  const [fits, setFits] = useState(true);
  const [step, setStep] = useState<Step>({ at: 'ready' });
  const [problem, setProblem] = useState<string | null>(null);
  const [mic, setMic] = useState<Microphone | null>(null);
  const [mics, setMics] = useState<[string, string][]>([]);
  const [wanted, setWanted] = useState<string | undefined>(undefined);
  const [tries, setTries] = useState(0);
  /** The scene that is read now. */
  const [reading, setReading] = useState<string | null>(null);
  const marks = useRef<Mark[]>([]);
  const own = pace === 'own';
  const only = what === 'scene' && here ? here.id : null;
  /** The scenes that are read. The one alone stays the same while the preview shows others. */
  const scenes = only === null ? playing : playing.filter((scene) => scene.id === only);
  const { at } = step;
  const busy = at === 'counting' || at === 'recording';
  /** There is something that closing would lose. */
  const held = busy || at === 'saving' || at === 'unsaved';

  // The microphone, from when this opens, so that the person sees that it hears them.
  useEffect(() => {
    let mine: Microphone | null = null;
    let over = false;
    Microphone.open(wanted, () => {
      if (over) return;
      setProblem(whyNot(new DOMException('', 'NotFoundError')));
      // What was said until then is kept.
      if (keys.current.at === 'recording') void keys.current.stop();
      setMic(null);
    }).then(
      async (opened) => {
        if (over) return opened.close();
        mine = opened;
        setMic(opened);
        setProblem(null);
        setMics(await Microphone.all().catch(() => []));
      },
      (error) => !over && setProblem(whyNot(error)),
    );
    return () => {
      over = true;
      setMic(null);
      mine?.close();
    };
  }, [wanted, tries]);

  /** Put a take on the timeline. It is not lost when that fails. */
  const land = useCallback(
    async (file: File) => {
      setStep({ at: 'saving' });
      setProblem(null);
      try {
        const { src, recording } = await studio.keepTake(editor.path, file.name, file);
        editor.addRecording(src, recording);
        const { cues, lengths } = cutTake(editor.getState().clip, {
          src,
          recording,
          marks: marks.current,
          along: !own,
        });
        editor.record(false);
        if (!cues.length) {
          setProblem(
            'Nothing was heard in this take, so nothing was changed. Check the microphone.',
          );
          return setStep({ at: 'ready' });
        }
        const heard = cues.map((cue) => cue.scene!);
        const read = marks.current.map((mark) => mark.scene);
        const longer = fits ? Object.entries(lengths) : [];
        editor.change((doc, now) => {
          removeCues(doc, now, replacedBy(now, heard, read));
          addCues(doc, now, cues);
          for (const [scene, seconds] of longer) setScene(doc, scene, { seconds });
        });
        setStep({ at: 'done', scenes: heard, longer: longer.length });
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
        setStep({ at: 'unsaved', file });
      }
    },
    [editor, fits, own],
  );

  const stopping = useRef(false);
  const stop = useCallback(async () => {
    if (!mic || stopping.current) return;
    stopping.current = true;
    setStep({ at: 'saving' });
    setReading(null);
    editor.pause();
    try {
      await land(await mic.stop());
    } catch (error) {
      editor.record(false);
      setProblem(error instanceof Error && error.message ? error.message : whyNot(error));
      setStep({ at: 'ready' });
    } finally {
      stopping.current = false;
    }
  }, [editor, land, mic]);

  const begin = () => {
    if (!scenes[0]) return;
    setProblem(null);
    editor.record(true);
    if (state.loop) editor.toggleLoop();
    // At the person's own pace a scene stands still, so it stands where it can be seen.
    editor.goToScene(scenes[0].id, own ? undefined : 0);
    setReading(scenes[0].id);
    setStep({ at: 'counting', left: 3 });
  };
  /** Give it up before anything is recorded. */
  const cancel = () => {
    editor.record(false);
    setReading(null);
    setStep({ at: 'ready' });
  };

  /** Get ready for another take. A microphone that went away is looked for again. */
  const again = () => {
    setProblem(null);
    setStep({ at: 'ready' });
    if (!mic) setTries(tries + 1);
  };

  const left = step.at === 'counting' ? step.left : null;
  useEffect(() => {
    if (left === null) return;
    let over = false;
    const timer = setTimeout(async () => {
      if (left > 1) return setStep({ at: 'counting', left: left - 1 });
      if (!mic || !reading) return;
      try {
        await mic.start();
      } catch (error) {
        setProblem(whyNot(error));
        return cancel();
      }
      if (over) return void mic.stop().catch(() => {});
      marks.current = [{ scene: reading, at: 0 }];
      setStep({ at: 'recording' });
      if (own) return;
      marks.current = [{ scene: reading, at: mic.time }];
      if (only === null) editor.play();
      else editor.present(reading);
    }, 1000);
    return () => {
      over = true;
      clearTimeout(timer);
    };
    // Only the count drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  const index = scenes.findIndex((scene) => scene.id === reading);
  const next = useCallback(() => {
    const scene = scenes[index + 1];
    if (!scene || !mic) return void stop();
    marks.current.push({ scene: scene.id, at: mic.time });
    setReading(scene.id);
    editor.goToScene(scene.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, mic, stop, scenes.length]);

  // With the clip, the scenes go by themselves, and the take ends with the last.
  const recording = at === 'recording';
  useEffect(() => {
    if (!recording || own || !mic) return;
    const last = marks.current.at(-1);
    if (state.playing && state.scene && last && state.scene !== last.scene) {
      marks.current.push({ scene: state.scene, at: mic.time });
      setReading(state.scene);
    }
    if (!state.playing) void stop();
  }, [recording, own, mic, state.playing, state.scene, stop]);

  // Unplugged before it began, there is nothing to keep.
  useEffect(() => {
    if (at === 'counting' && !mic) cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, mic]);

  // The keys belong to the take while there is one, wherever they are pressed.
  const keys = useRef({ next, stop, cancel, own, at });
  keys.current = { next, stop, cancel, own, at };
  useEffect(() => {
    if (!busy) return;
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
      const { next, stop, cancel, own, at } = keys.current;
      e.stopImmediatePropagation();
      const goes = [' ', 'Enter', 'ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key);
      if (!goes && e.key !== 'Escape') return;
      e.preventDefault();
      if (e.repeat) return;
      if (at === 'counting') {
        if (e.key === 'Escape') cancel();
      } else if (e.key === 'Escape') void stop();
      // On a button, these keys press it.
      else if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof HTMLButtonElement)
        e.target.click();
      else if (own) next();
    };
    // A button is pressed when the space bar goes up again, which is one press too many here.
    const lift = (e: KeyboardEvent) => e.key === ' ' && e.preventDefault();
    addEventListener('keydown', press, true);
    addEventListener('keyup', lift, true);
    return () => {
      removeEventListener('keydown', press, true);
      removeEventListener('keyup', lift, true);
    };
  }, [busy]);
  // Closed in the middle, by going to another page, nothing stays behind.
  useEffect(() => () => editor.record(false), [editor]);

  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => main.current?.focus({ preventScroll: true }), [at, mic]);

  const choose = useRef<HTMLInputElement>(null);
  const use = async (file: File) => {
    setProblem(null);
    setStep({ at: 'saving' });
    try {
      await addRecording(editor, file, only === null ? {} : { scene: only });
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setStep({ at: 'ready' });
    }
  };
  const lastOne = index === scenes.length - 1;
  const written = scenes.some((scene) => saidIn(clip, scene.id).trim());
  return (
    <section
      className="mc-timeline mc-recorder"
      aria-label="Record narration"
      data-region
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || held) return;
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>Record narration</h2>
        {recording && mic && <Elapsed mic={mic} onLongest={() => void stop()} />}
        {mic && <Level mic={mic} />}
        <IconButton label="Close" size="sm" disabled={held} onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </header>
      <div className="mc-recorder-body">
        <Script
          scenes={scenes}
          reading={reading}
          mic={recording ? mic : null}
          since={() => marks.current.at(-1)?.at ?? 0}
          along={!own}
        />
        {step.at === 'counting' && (
          <div className="mc-count" role="status">
            {step.left}
          </div>
        )}
        <div className="mc-recorder-side">
          {busy ? (
            <>
              {own ? (
                <>
                  <Button ref={main} variant="primary" disabled={!recording} onClick={next}>
                    {lastOne ? 'Finish' : 'Next scene'}
                  </Button>
                  <p className="mc-hint">
                    Read the words of the scene, then press Space to go on to the next.
                  </p>
                </>
              ) : (
                <p className="mc-hint">Read along as the clip plays. It stops at the end.</p>
              )}
              <Button
                ref={own ? undefined : main}
                onClick={() => (recording ? void stop() : cancel())}
              >
                <Square size={14} aria-hidden="true" />
                {recording ? 'Stop' : 'Cancel'}
              </Button>
            </>
          ) : step.at === 'unsaved' ? (
            <>
              <p className="mc-export-problem" role="alert">
                The take is not saved yet. {problem}
              </p>
              <Button ref={main} variant="primary" onClick={() => void land(step.file)}>
                Save it again
              </Button>
              <Button
                onClick={() => {
                  editor.record(false);
                  again();
                }}
              >
                Throw it away
              </Button>
            </>
          ) : step.at === 'done' ? (
            <>
              <p role="status">
                <strong>The narration is on the timeline.</strong>{' '}
                {step.scenes.length === 1
                  ? 'One scene has it.'
                  : `${step.scenes.length} scenes have their part of it.`}
                {step.longer === 1 && ' One scene is longer now, so that it fits.'}
                {step.longer > 1 && ` ${step.longer} scenes are longer now, so that it fits.`}
              </p>
              <Button
                ref={main}
                variant="primary"
                onClick={() => {
                  onClose();
                  editor.goToScene(step.scenes[0]!, 0);
                  editor.play();
                }}
              >
                <Play size={14} aria-hidden="true" />
                Play it
              </Button>
              <Button onClick={again}>Record again</Button>
              <Button onClick={onClose}>Done</Button>
            </>
          ) : (
            <>
              <Select
                label="What to record"
                value={only === null ? 'clip' : 'scene'}
                options={[
                  ['clip', 'The whole clip'],
                  ...(here ? [['scene', `Only “${here.name}”`] as [string, string]] : []),
                ]}
                onChange={setWhat}
              />
              <Select
                label="Pace"
                value={pace}
                options={[
                  ['own', 'At your own pace'],
                  ['clip', 'While the clip plays'],
                ]}
                onChange={setPace}
              />
              {mics.length > 1 && (
                <Select
                  label="Microphone"
                  value={mic?.id ?? wanted ?? ''}
                  options={mics}
                  onChange={setWanted}
                />
              )}
              <div className="mc-recorder-fit">
                <span aria-hidden="true">Make scenes longer to fit</span>
                <Switch label="Make scenes longer to fit" checked={fits} onChange={setFits} />
              </div>
              {problem && (
                <p className="mc-export-problem" role="alert">
                  {problem}
                </p>
              )}
              {!written && !problem && (
                <p className="mc-hint">
                  Nothing is written to say yet. You can still speak freely, or ask the AI for a
                  script.
                </p>
              )}
              {mic || !problem ? (
                <Button
                  ref={main}
                  variant="primary"
                  disabled={!mic || at === 'saving' || !editor.editable || !scenes.length}
                  onClick={begin}
                >
                  <Mic size={14} aria-hidden="true" />
                  {at === 'saving' ? 'Saving' : 'Record'}
                </Button>
              ) : (
                <Button ref={main} variant="primary" onClick={() => setTries(tries + 1)}>
                  Try again
                </Button>
              )}
              <Button
                disabled={at === 'saving' || !editor.editable}
                onClick={() => choose.current?.click()}
              >
                <AudioLines size={14} aria-hidden="true" />
                Use a recording
              </Button>
              <SoundFile ref={choose} onFile={(file) => void use(file)} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** The browser's way to choose a sound file, which a button opens. */
export function SoundFile({
  ref,
  onFile,
}: {
  ref: React.Ref<HTMLInputElement>;
  onFile: (file: File) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      hidden
      aria-label="A sound file"
      accept="audio/*,video/mp4,video/quicktime,video/webm,.flac,.opus,.m4a"
      onChange={(e) => {
        const file = e.target.files?.[0];
        // The same file can be chosen again.
        e.target.value = '';
        if (file) onFile(file);
      }}
    />
  );
}

/** Do this at every frame that the browser draws. */
function useFrames(show: () => void) {
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => {
    let frame = 0;
    const run = () => {
      latest.current();
      frame = requestAnimationFrame(run);
    };
    run();
    return () => cancelAnimationFrame(frame);
  }, []);
}

/** How loud the microphone is. */
export function Level({ mic }: { mic: Microphone }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  useFrames(() => {
    // Up at once, and down slowly.
    shown.current = Math.max(mic.level(), shown.current - 0.02);
    ref.current?.style.setProperty('width', `${shown.current * 100}%`);
  });
  return (
    <span className="mc-level" role="img" aria-label="How loud the microphone is">
      <span ref={ref} />
    </span>
  );
}

function Elapsed({ mic, onLongest }: { mic: Microphone; onLongest: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useFrames(() => {
    if (ref.current) ref.current.textContent = clock(mic.time, 0);
    if (mic.time > LONGEST) onLongest();
  });
  return (
    <span className="mc-elapsed">
      <span aria-hidden="true" className="mc-live" />
      <span ref={ref} />
    </span>
  );
}

/** What is said, scene by scene. The line that is read now stays in the middle. */
function Script({
  scenes,
  reading,
  mic,
  since,
  along,
}: {
  scenes: Scene[];
  reading: string | null;
  mic: Microphone | null;
  /** When the scene began, in seconds of the recording. */
  since: () => number;
  /** The clip plays along, so the words take as long as the scene. */
  along: boolean;
}) {
  const [, { clip }] = useEditor();
  const list = useRef<HTMLOListElement>(null);
  const wentTo = useRef(0);
  useFrames(() => {
    const box = list.current;
    const item = box?.querySelector<HTMLElement>('[aria-current]');
    if (!box || !item) return;
    const scene = scenes.find((s) => s.id === reading);
    const words = countOf(saidIn(clip, reading ?? ''));
    const takes = along ? (scene?.seconds ?? 1) : Math.max(1, words / PACE);
    const part = mic ? Math.min(1, Math.max(0, (mic.time - since()) / takes)) : 0;
    const line = Math.min(40, item.offsetHeight);
    const at = item.offsetTop + line / 2 + part * (item.offsetHeight - line);
    const to = Math.max(0, at - box.clientHeight * 0.4);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The browser keeps whole pixels, so where it is between two is kept here.
    if (Math.abs(wentTo.current - box.scrollTop) > 2) wentTo.current = box.scrollTop;
    wentTo.current += (to - wentTo.current) * (still ? 1 : 0.12);
    box.scrollTop = wentTo.current;
  });
  return (
    <ol ref={list} className="mc-reading" aria-label="What is said" tabIndex={0}>
      {scenes.map((scene) => {
        const said = saidIn(clip, scene.id).trim();
        return (
          <li key={scene.id} aria-current={scene.id === reading ? 'step' : undefined}>
            <span>{scene.name}</span>
            <p data-empty={!said || undefined}>{said || 'Nothing is written for this scene.'}</p>
          </li>
        );
      })}
    </ol>
  );
}
