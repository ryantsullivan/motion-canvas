// Recording the screen, the camera or both, in the browser. It shows what will be recorded as the clip
// will have it, and puts it into a scene.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton, PropertyRow, Select, Switch } from '@canvas/design';
import { beginDialog } from './dialogs';
import { canBlur } from './blur';
import { useEditor, useKept } from './hooks';
import { Play, Square, Video, X } from './icons';
import { land, type Kept } from './landing';
import { Microphone, whyNot } from './microphone';
import { Level } from './Recorder';
import {
  Camera,
  LONGEST,
  Shooting,
  canRecord,
  canShare,
  chooseScreen,
  noCamera,
  type Shot,
} from './recording';
import { clock } from './timing';

type What = 'both' | 'screen' | 'camera';
type Step =
  | { at: 'ready' }
  /** The browser asks what to show. */
  | { at: 'choosing' }
  | { at: 'counting'; left: number }
  | { at: 'recording' }
  | { at: 'saving' }
  /** It could not be saved, and is kept here until it is. */
  | { at: 'unsaved'; shot: Shot }
  | { at: 'done'; scene: string };

const NONE = 'none';
const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : String(error);

export function RecordDialog({ onClose }: { onClose: () => void }) {
  const [editor, { clip }] = useEditor();
  const [what, setWhat] = useState<What>(canShare() ? 'both' : 'camera');
  const [wantedCamera, wantCamera] = useState<string | undefined>(undefined);
  const [wantedMic, wantMic] = useState<string | undefined>(undefined);
  const [cameras, setCameras] = useState<[string, string][]>([]);
  const [mics, setMics] = useState<[string, string][]>([]);
  const [blurs, setBlurs] = useKept('motion-canvas.blur', false);
  const [writes, setWrites] = useKept('motion-canvas.write-captions', true);
  const [camera, setCamera] = useState<Camera | null>(null);
  /** What the camera gives now: clear or blurred. */
  const [face, setFace] = useState<MediaStreamTrack | null>(null);
  const [mic, setMic] = useState<Microphone | null>(null);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [step, setStep] = useState<Step>({ at: 'ready' });
  const [problem, setProblem] = useState<string | null>(null);
  /** Why the camera is off, when it is not by choice. */
  const [dark, setDark] = useState<string | null>(null);
  const [silence, setSilence] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const shooting = useRef<Shooting | null>(null);
  const kept = useRef<Kept>({});
  const gone = useRef(false);
  const { at } = step;
  const busy = at === 'counting' || at === 'recording';
  /** There is something that closing would lose. */
  const held = busy || at === 'saving' || at === 'unsaved';
  const withCamera = what !== 'screen';
  const withScreen = what !== 'camera';
  const blurred = blurs && canBlur;

  const say = (error: unknown) => setProblem(messageOf(error));

  /** Put a recording into a scene. It is not lost when that fails. */
  const save = useCallback(
    async (shot: Shot) => {
      setStep({ at: 'saving' });
      setProblem(null);
      try {
        const { scene, said } = await land(editor, shot, kept.current);
        kept.current = {};
        editor.record(false);
        if (writes && said) {
          if (now.current.dark) editor.say(now.current.dark, true);
          onClose();
          return void editor.speech.start({ kind: 'captions', src: said, scene });
        }
        setStep({ at: 'done', scene });
      } catch (error) {
        say(error);
        setStep({ at: 'unsaved', shot });
      }
    },
    [editor, onClose, writes],
  );

  const letGo = useCallback(() => {
    shooting.current?.close();
    shooting.current = null;
    setScreen((was) => {
      was?.getTracks().forEach((track) => track.stop());
      return null;
    });
  }, []);

  const cancel = useCallback(() => {
    letGo();
    editor.record(false);
    setStep({ at: 'ready' });
  }, [editor, letGo]);

  const stop = useCallback(async () => {
    const { current } = shooting;
    if (!current) return;
    // Only the first of several reasons to stop counts.
    shooting.current = null;
    setStep({ at: 'saving' });
    try {
      const shot = await current.stop();
      current.close();
      letGo();
      await save(shot);
    } catch (error) {
      current.close();
      cancel();
      say(error);
    }
  }, [cancel, letGo, save]);
  /** Whether the microphone is there, or known not to be. A recording must not begin without it unnoticed. */
  const hears = wantedMic === NONE || !!mic || !!silence;
  const ready = (!withCamera || !!face) && hears;
  const now = useRef({ at, stop, cancel, ready, mic, dark });
  now.current = { at, stop, cancel, ready, mic, dark };
  /** Something that is recorded went away. What there is until then is kept. */
  const lost = useCallback(() => {
    const { at, stop, cancel } = now.current;
    if (at === 'recording') void stop();
    else if (at === 'counting') cancel();
  }, []);

  // The camera, from when it is wanted, so that the person sees themselves before they begin.
  useEffect(() => {
    setDark(null);
    if (!withCamera) return;
    let mine: Camera | null = null;
    let over = false;
    Camera.open(wantedCamera, (why) => {
      if (over) return;
      setDark(why);
      lost();
      mine?.close();
      setCamera(null);
      setFace(null);
    }).then(
      async (opened) => {
        if (over) return opened.close();
        mine = opened;
        setCamera(opened);
        setCameras(await Camera.all().catch(() => []));
      },
      (error) => !over && setDark(noCamera(error)),
    );
    return () => {
      over = true;
      setCamera(null);
      setFace(null);
      mine?.close();
    };
  }, [withCamera, wantedCamera, tries, lost]);

  useEffect(() => {
    if (!camera) return;
    let over = false;
    // Nothing clear shows while the blur gets ready.
    setFace(null);
    camera.blur(blurred).then(
      () => !over && setFace(camera.track),
      (error) => {
        if (over) return;
        // Not clear instead: the person asked for what is behind them to be hidden.
        camera.close();
        setCamera(null);
        setDark(messageOf(error));
      },
    );
    return () => {
      over = true;
    };
  }, [camera, blurred]);

  useEffect(() => {
    setSilence(null);
    if (wantedMic === NONE) return;
    let mine: Microphone | null = null;
    let over = false;
    Microphone.open(wantedMic, () => {
      if (over) return;
      setMic(null);
      setSilence('The microphone is gone.');
      lost();
    }).then(
      async (opened) => {
        if (over) return opened.close();
        mine = opened;
        setMic(opened);
        setSilence(null);
        setMics(await Microphone.all().catch(() => []));
      },
      (error) => !over && setSilence(whyNot(error).replace(/ You can also use a recording.*/, '')),
    );
    return () => {
      over = true;
      setMic(null);
      mine?.close();
    };
  }, [wantedMic, tries, lost]);

  const begin = async () => {
    setProblem(null);
    editor.pause();
    if (withScreen) {
      setStep({ at: 'choosing' });
      try {
        const shared = await chooseScreen();
        const here = now.current;
        // They chose none, which is an answer too, or closed this meanwhile, or a device went away.
        if (!shared || gone.current || !here.ready || (mic && !here.mic)) {
          shared?.getTracks().forEach((track) => track.stop());
          return setStep({ at: 'ready' });
        }
        shared.getVideoTracks()[0]!.addEventListener('ended', lost);
        setScreen(shared);
      } catch (error) {
        setStep({ at: 'ready' });
        return say(error);
      }
    }
    editor.record(true);
    setStep({ at: 'counting', left: 3 });
  };

  const left = step.at === 'counting' ? step.left : null;
  useEffect(() => {
    if (left === null) return;
    const timer = setTimeout(async () => {
      if (left > 1) return setStep({ at: 'counting', left: left - 1 });
      const mine = new Shooting({
        ...(screen ? { screen } : {}),
        ...(withCamera && face ? { camera: face } : {}),
        ...(mic ? { mic: mic.track } : {}),
      });
      shooting.current = mine;
      try {
        await mine.start();
        // Cancelled while it started.
        if (shooting.current === mine) setStep({ at: 'recording' });
      } catch (error) {
        if (shooting.current !== mine) return;
        cancel();
        say(error);
      }
    }, 1000);
    return () => clearTimeout(timer);
    // Only the count drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  const recording = at === 'recording';
  useEffect(() => {
    if (!recording) return;
    // Not by the browser's frames, which stand still while the person is in another window.
    const timer = setTimeout(() => void now.current.stop(), LONGEST * 1000);
    return () => clearTimeout(timer);
  }, [recording]);

  // Closed in the middle, by going to another page, nothing stays on.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      letGo();
      editor.record(false);
    };
  }, [editor, letGo]);

  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => main.current?.focus({ preventScroll: true }), [at]);
  useEffect(() => {
    // It can only have the keyboard once it can be pressed, and does not take it from another control.
    const on = document.activeElement;
    if (!on || on === document.body || on.getAttribute('role') === 'dialog')
      main.current?.focus({ preventScroll: true });
  }, [ready]);
  const made = step.at === 'done' ? clip.scenes.find((s) => s.id === step.scene) : undefined;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !held && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          className="dc-dialog mc-shoot"
          onOpenAutoFocus={beginDialog}
          aria-describedby={undefined}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Record screen or camera</Dialog.Title>
            {recording && <Elapsed shooting={shooting} />}
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm" disabled={held}>
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="mc-shoot-body">
            <div className="mc-shoot-view" data-what={what}>
              {withScreen &&
                (screen ? (
                  <Live stream={screen} label="The screen" />
                ) : (
                  <p>
                    {at === 'ready' || at === 'choosing'
                      ? 'The browser asks what to show when you press Record.'
                      : 'The recording has ended.'}
                  </p>
                ))}
              {withCamera &&
                (face ? (
                  <Live track={face} label="The camera" mirrored />
                ) : (
                  <p className="mc-shoot-face">
                    {dark ? 'The camera is off.' : 'Turning the camera on'}
                  </p>
                ))}
              {step.at === 'counting' && (
                <div className="mc-shoot-count" role="status">
                  {step.left}
                </div>
              )}
            </div>
            <div className="mc-shoot-side">
              {busy ? (
                <>
                  <p>
                    {withScreen
                      ? 'Go to what you want to show. Come back here to stop, or stop sharing in the browser.'
                      : 'Look into the camera, and stop when you are done.'}
                  </p>
                  <p className="mc-hint">It stops by itself after five minutes.</p>
                  {mic && <Level mic={mic} />}
                  <Button
                    ref={main}
                    variant={recording ? 'primary' : undefined}
                    onClick={() => (recording ? void stop() : cancel())}
                  >
                    <Square size={14} aria-hidden="true" />
                    {recording ? 'Stop' : 'Cancel'}
                  </Button>
                </>
              ) : step.at === 'choosing' ? (
                <p role="status">Choose what to show in the window that the browser opened.</p>
              ) : step.at === 'saving' ? (
                <p role="status">Copying the recording into the clip</p>
              ) : step.at === 'unsaved' ? (
                <>
                  <p className="mc-export-problem" role="alert">
                    The recording is not saved yet. {problem}
                  </p>
                  <Button ref={main} variant="primary" onClick={() => void save(step.shot)}>
                    Save it again
                  </Button>
                  <Button
                    onClick={() => {
                      kept.current = {};
                      setProblem(null);
                      cancel();
                    }}
                  >
                    Throw it away
                  </Button>
                </>
              ) : step.at === 'done' ? (
                <>
                  <p role="status">
                    <strong>The recording is in the clip.</strong> It is the scene “
                    {made?.name ?? 'Recording'}”.
                  </p>
                  {dark && <p className="mc-hint">{dark}</p>}
                  <Button
                    ref={main}
                    variant="primary"
                    onClick={() => {
                      onClose();
                      editor.goToScene(step.scene, 0);
                      editor.play();
                    }}
                  >
                    <Play size={14} aria-hidden="true" />
                    Play it
                  </Button>
                  <Button onClick={() => setStep({ at: 'ready' })}>Record another</Button>
                  <Button onClick={onClose}>Done</Button>
                </>
              ) : (
                <>
                  <PropertyRow label="Show">
                    <Select
                      label="What to record"
                      value={what}
                      options={[
                        ...(canShare()
                          ? ([
                              ['both', 'Screen and camera'],
                              ['screen', 'Only the screen'],
                            ] as [string, string][])
                          : []),
                        ['camera', 'Only the camera'],
                      ]}
                      onChange={(to) => {
                        setProblem(null);
                        setWhat(to as What);
                      }}
                    />
                  </PropertyRow>
                  {withCamera && cameras.length > 1 && (
                    <PropertyRow label="Camera">
                      <Select
                        label="Camera"
                        value={camera?.id ?? wantedCamera ?? ''}
                        options={cameras}
                        onChange={wantCamera}
                      />
                    </PropertyRow>
                  )}
                  {withCamera && (
                    <div className="mc-recorder-fit">
                      <span aria-hidden="true">Blur the background</span>
                      <Switch
                        label="Blur the background"
                        checked={blurred}
                        disabled={!canBlur}
                        onChange={(on) => {
                          setBlurs(on);
                          // It went off when the blur did not work.
                          if (camera) return;
                          setProblem(null);
                          setTries(tries + 1);
                        }}
                      />
                    </div>
                  )}
                  {withCamera && !canBlur && (
                    <p className="mc-hint">Only Chrome and Edge can blur the background.</p>
                  )}
                  <PropertyRow label="Voice">
                    <Select
                      label="Microphone"
                      value={wantedMic === NONE ? NONE : (mic?.id ?? wantedMic ?? '')}
                      options={[
                        ...(mics.length ? mics : ([['', 'Microphone']] as [string, string][])),
                        [NONE, 'No microphone'],
                      ]}
                      onChange={wantMic}
                    />
                  </PropertyRow>
                  {mic && <Level mic={mic} />}
                  {!hears && (
                    <p className="mc-hint" role="status">
                      Turning the microphone on. The browser may ask you to allow it.
                    </p>
                  )}
                  {silence && wantedMic !== NONE && (
                    <p className="mc-hint" role="status">
                      {silence} Without it, the recording has no voice.
                    </p>
                  )}
                  <div className="mc-recorder-fit">
                    <span aria-hidden="true">Write captions of what is said</span>
                    <Switch
                      label="Write captions of what is said"
                      checked={writes}
                      onChange={setWrites}
                    />
                  </div>
                  {(problem ?? dark) && (
                    <p className="mc-export-problem" role="alert">
                      {problem ?? dark}
                    </p>
                  )}
                  {!canRecord() ? (
                    <p className="mc-export-problem" role="alert">
                      This browser cannot record here. You can add a video that was made elsewhere.
                    </p>
                  ) : dark && withCamera && !camera ? (
                    <Button
                      ref={main}
                      variant="primary"
                      onClick={() => {
                        setProblem(null);
                        setTries(tries + 1);
                      }}
                    >
                      Try again
                    </Button>
                  ) : (
                    <Button
                      ref={main}
                      variant="primary"
                      disabled={!ready || !editor.editable}
                      onClick={() => void begin()}
                    >
                      <Video size={14} aria-hidden="true" />
                      Record
                    </Button>
                  )}
                  <p className="mc-hint">Up to five minutes. It stays in the clip’s folder.</p>
                </>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What a camera or a screen shows now. People know themselves from the mirror, so a face can be one. */
function Live({
  stream,
  track,
  label,
  mirrored = false,
}: {
  stream?: MediaStream;
  track?: MediaStreamTrack;
  label: string;
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream ?? new MediaStream(track ? [track] : []);
  }, [stream, track]);
  return (
    <video
      ref={ref}
      aria-label={label}
      className={mirrored ? 'mc-shoot-face' : undefined}
      data-mirrored={mirrored || undefined}
      autoPlay
      muted
      playsInline
    />
  );
}

/** How long it has been going, here and in the name of the tab. */
function Elapsed({ shooting }: { shooting: React.RefObject<Shooting | null> }) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    const was = document.title;
    const show = () => {
      const seconds = shooting.current?.time ?? 0;
      setTime(seconds);
      document.title = `Recording ${clock(seconds, 0)}`;
    };
    const timer = setInterval(show, 500);
    return () => {
      clearInterval(timer);
      document.title = was;
    };
  }, [shooting]);
  return (
    <span className="mc-elapsed">
      <span aria-hidden="true" className="mc-live" />
      {clock(time, 0)} of {clock(LONGEST, 0)}
    </span>
  );
}
