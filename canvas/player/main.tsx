// A clip that was exported as one HTML file: it plays from a file share or a mail, offline, and its words,
// numbers and timing can be changed without the project it came from.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, IconButton, PropertyRow, Select, TooltipProvider } from '@canvas/design';
import { playScene, type Player } from '@canvas/design/motion';
import { load, setKit } from '../frame/modules';
import { ADDED } from '../src/timing';
import { NumberField, WordsField } from '../src/Fields';
import { beginsOf, partAt, stand, takeOver, takingOf, type Taking } from '../src/begins';
import {
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  PencilLine,
  Play,
  Volume2,
  VolumeX,
  X,
} from '../src/icons';
import { words } from '../src/names';
import { Speaker } from '../src/speaker';
import { clock, landed } from '../src/timing';
import { Comments } from './comments';
import {
  asExported,
  changesOf,
  codeOf,
  figureName,
  figuresOf,
  isMove,
  partOf,
  playingOf,
  withFigure,
  withMove,
  withScene,
  type Film,
  type FilmScene,
} from './film';

const holdsFilm = document.getElementById('film')!;
/** The file as it came, to save a copy of it. Nothing has touched the page yet. */
const page = document.documentElement.outerHTML;

/** This file with another film in it. */
function copyOf(film: Film): Blob {
  const data = JSON.stringify(film).replace(/</g, '\\u003c');
  const at = page.indexOf(holdsFilm.textContent);
  const html = `<!doctype html>\n${page.slice(0, at)}${data}${page.slice(at + holdsFilm.textContent.length)}`;
  // The page was read before its last script had ended.
  return new Blob([html], { type: 'text/html' });
}

function save(film: Film) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(copyOf(film));
  const name = decodeURIComponent(location.pathname.split('/').at(-1) ?? '').replace(
    /\.html?$/,
    '',
  );
  link.download = `${name || 'clip'}-changed.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const problem = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One scene, drawn at `time` while it shows. */
function Scene({
  film,
  scene,
  time,
  shows,
  over,
}: {
  film: Film;
  scene: FilmScene;
  time: number;
  shows: boolean;
  /** How far it is with the other scene that shows, and whether it is the one that goes. */
  over: (Taking & { goes: boolean }) | null;
}) {
  const around = useRef<HTMLDivElement>(null);
  const { paper } = film.look;
  const { how, part = 1, goes, circle } = over ?? {};
  const { x = 0, y = 0, reach = 0 } = circle ?? {};
  // Before the browser paints, or a scene that comes in shows whole for a frame.
  useLayoutEffect(() => {
    const own = around.current!;
    if (!how) return stand(own);
    // Each of the two sees to itself.
    const other = { style: {} as CSSStyleDeclaration };
    const taking = { how, part, circle: { x, y, reach } };
    if (goes) takeOver(taking, other, own, paper);
    else takeOver(taking, own, other, paper);
  }, [how, part, goes, x, y, reach, paper]);
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(null);
  const now = useRef({ time, timeline: scene.timeline });
  const [wrong, setWrong] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const { pictures, length, code: marked, modules: own, words } = scene;
  // Not made anew by a change of the timing, which would load the scene again.
  const { code, modules } = useMemo(
    () => codeOf({ code: marked, modules: own, words }),
    [marked, own, words],
  );
  const { width, height } = film;
  useEffect(() => {
    now.current = { time, timeline: scene.timeline };
  });
  useEffect(() => {
    let over = false;
    // It draws into a place of its own, so that the one before stays until this one is there.
    const place = document.createElement('div');
    load(code, pictures, modules).then(
      ({ default: Drawn }) => {
        if (over) return;
        try {
          const { timeline } = now.current;
          const onError = (error: unknown) => setWrong(problem(error));
          setWrong(null);
          const size = { width, height, length, kit: ADDED };
          const mine = playScene(place, { Scene: Drawn, timeline, ...size, onError });
          const old = player.current;
          player.current = mine;
          holder.current?.replaceChildren(place);
          // React may be drawing right now.
          setTimeout(() => old?.unmount());
          setReady((n) => n + 1);
        } catch (error) {
          setWrong(problem(error));
        }
      },
      (error: unknown) => !over && setWrong(problem(error)),
    );
    return () => {
      over = true;
    };
  }, [code, pictures, modules, width, height, length]);
  useEffect(
    () => () => {
      const old = player.current;
      player.current = null;
      setTimeout(() => old?.unmount());
    },
    [],
  );
  useLayoutEffect(() => player.current?.setTimeline(scene.timeline), [scene.timeline, ready]);
  useLayoutEffect(() => {
    if (shows) player.current?.seek(time);
  }, [shows, time, ready, scene.timeline]);
  return (
    <div ref={around} className="scene" data-shown={shows || undefined}>
      <div ref={holder} />
      {wrong && (
        <p className="wrong" role="alert">
          This scene cannot be drawn. {wrong}
        </p>
      )}
    </div>
  );
}

function Editor({
  film,
  scene,
  onScene,
  onChange,
  onClose,
}: {
  film: Film;
  scene: FilmScene;
  onScene: (id: string) => void;
  onChange: (film: Film) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { timeline, length } = scene;
  const changes = changesOf(film);
  const set = (change: Parameters<typeof withScene>[2]) => {
    setCopied(false);
    onChange(withScene(film, scene.id, change));
  };
  const figures = figuresOf(timeline);
  const moves = Object.entries(timeline.tracks ?? {}).filter(
    ([, track]) => isMove(track.enter) || isMove(track.exit),
  );
  const copy = () =>
    navigator.clipboard.writeText(changes.join('\n')).then(
      () => setCopied(true),
      () => {},
    );
  return (
    <aside className="editor" aria-label="Change this clip">
      <header>
        <h1>Change this clip</h1>
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </header>
      <div className="fields">
        {film.scenes.length > 1 && (
          <Select
            label="Scene"
            value={scene.id}
            options={film.scenes.map(({ id, name }) => [id, name])}
            onChange={onScene}
          />
        )}
        {scene.words.length > 0 && (
          <section>
            <h2>Words</h2>
            {scene.words.map(({ key, element, text }, n) => (
              <WordsField
                key={scene.id + key}
                label={/[/:]/.test(element) ? `Words ${n + 1}` : `Words of ${words(element)}`}
                value={text}
                onChange={(text) =>
                  set({ words: scene.words.map((it, m) => (m === n ? { ...it, text } : it)) })
                }
              />
            ))}
          </section>
        )}
        {figures.length > 0 && (
          <section>
            <h2>Numbers</h2>
            {figures.map((figure) => (
              <PropertyRow key={figure.element + figure.property} label={figureName(figure)}>
                <NumberField
                  label={figureName(figure)}
                  value={figure.value}
                  onChange={(value) =>
                    set({
                      timeline: withFigure(
                        timeline,
                        { ...figure, value },
                        (scene.first ?? scene).timeline,
                      ),
                    })
                  }
                />
              </PropertyRow>
            ))}
          </section>
        )}
        <section>
          <h2>Timing</h2>
          {!scene.part && (
            <PropertyRow label="This scene lasts">
              <NumberField
                label="Length of the scene"
                unit="s"
                step={0.1}
                min={0.5}
                max={600}
                value={length}
                onChange={(length) => set({ length })}
              />
            </PropertyRow>
          )}
          {moves.flatMap(([element, track]) =>
            (['enter', 'exit'] as const).flatMap((way) => {
              const move = track[way];
              if (!isMove(move)) return [];
              const label = `${words(element)} ${way === 'enter' ? 'arrives' : 'leaves'} at`;
              return (
                <PropertyRow key={element + way} label={label}>
                  <NumberField
                    label={label}
                    unit="s"
                    step={0.1}
                    min={0}
                    max={length}
                    value={move.at}
                    onChange={(at) => set({ timeline: withMove(timeline, element, way, at) })}
                  />
                </PropertyRow>
              );
            }),
          )}
          {film.sound && <p className="hint">The sound stays as it was when this file was made.</p>}
        </section>
      </div>
      <footer>
        <p className="hint" role="status">
          {copied
            ? 'Copied. Paste it in the chat with the AI to have the clip changed too.'
            : changes.length
              ? 'This file stays as it is. Save a copy to keep your changes.'
              : 'Nothing has changed yet.'}
        </p>
        <div>
          <Button size="sm" disabled={!changes.length} onClick={() => onChange(asExported(film))}>
            Start over
          </Button>
          <Button size="sm" disabled={!changes.length} onClick={() => void copy()}>
            Copy for the AI
          </Button>
          <Button size="sm" variant="primary" disabled={!changes.length} onClick={() => keep(film)}>
            Save a copy
          </Button>
        </div>
      </footer>
    </aside>
  );
}

/** The film that is in a file, this one or a copy. */
let kept: Film;
function keep(film: Film) {
  save(film);
  kept = film;
}
/** Whether closing the page would lose something. */
const unsaved = (film: Film) =>
  film !== kept &&
  (changesOf(film).join() !== changesOf(kept).join() ||
    JSON.stringify(film.comments ?? []) !== JSON.stringify(kept.comments ?? []));

/** When a scene looks best, within the part of it that plays. */
function bestOf(scene: FilmScene): number {
  const [from, to] = partOf(scene);
  return Math.min(Math.max(landed(scene.timeline.tracks ?? {}, scene.length), from), to - 0.001);
}

function Page({ first }: { first: Film }) {
  const [film, setFilm] = useState(first);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  /** Nothing was played yet, so the first scene shows as it looks best, and not empty as it begins. */
  const [poster, setPoster] = useState(true);
  const [quiet, setQuiet] = useState(false);
  const [side, setSide] = useState<'edit' | 'comments' | null>(null);
  const [draft, setDraft] = useState('');
  const [full, setFull] = useState(false);
  const speaker = useRef<Speaker>(null);
  const all = useMemo(() => playingOf(film), [film]);
  const end = all.at(-1)?.end ?? 0;
  const at = Math.min(time, end);
  const here = all.find((it) => at < it.end - 0.0005) ?? all.at(-1);
  /** The moment that shows. */
  const moment = poster && here ? here.start + bestOf(here.scene) - partOf(here.scene)[0] : at;
  /** What the clock says: with the comments or the fields open, the moment that they are about. */
  const told = side ? moment : at;
  /** The scene before stays in sight while this one takes over from it. */
  const before = here && all[all.indexOf(here) - 1];
  const begins = here && before ? beginsOf(here.scene) : null;
  const far =
    begins && partAt(begins, here!.scene.length, moment - here!.start + partOf(here!.scene)[0]);
  const taking = begins && far! < 1 ? takingOf(begins, far!, film) : null;
  /** What the person does now is about what shows, so that stays. */
  const stay = () => {
    setPlaying(false);
    setPoster(false);
    setTime(moment);
  };

  useEffect(() => {
    if (!film.sound) return;
    const mine = (speaker.current = new Speaker());
    void mine.load(film.sound).catch(() => {});
    return () => mine.close();
  }, [film.sound]);
  useEffect(() => {
    speaker.current?.follow(at, playing && !quiet);
  }, [at, playing, quiet]);
  useEffect(() => {
    if (!playing) return;
    let then = performance.now();
    let next = 0;
    const step = (now: number) => {
      // A page that was hidden goes on from where it was. The first frame can be from before the press.
      const by = Math.max(0, Math.min(now - then, 250)) / 1000;
      then = now;
      setTime((time) => Math.min(end, time + by));
      next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [playing, end]);
  if (playing && at >= end) setPlaying(false);

  const toggle = useCallback(() => {
    if (!playing && time >= end) setTime(0);
    setPoster(false);
    setPlaying(!playing);
  }, [playing, time, end]);
  const seek = (to: number) => {
    setPlaying(false);
    setPoster(false);
    setTime(Math.min(end, Math.max(0, to)));
  };
  const whole = () =>
    void (
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
    ).catch(() => {});
  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  useEffect(() => {
    const leaving = (e: BeforeUnloadEvent) => {
      if (draft.trim() || unsaved(film)) e.preventDefault();
    };
    addEventListener('beforeunload', leaving);
    return () => removeEventListener('beforeunload', leaving);
  }, [film, draft]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const on = e.target as HTMLElement;
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        on.closest('input:not([type=range]), textarea, select')
      )
        return;
      if (e.key === ' ' && !on.closest('button')) toggle();
      else if (e.key === 'ArrowLeft') seek(time - (e.shiftKey ? 1 : 0.1));
      else if (e.key === 'ArrowRight') seek(time + (e.shiftKey ? 1 : 0.1));
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(end);
      else if (e.key === 'f') whole();
      else if (e.key === 'm' && film.sound) setQuiet(!quiet);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });

  const goTo = (id: string) => {
    const there = all.find((it) => it.scene.id === id);
    if (!there) return;
    seek(there.start + bestOf(there.scene) - partOf(there.scene)[0]);
  };
  const { width, height } = film.frame ?? film;
  return (
    <main data-editing={side !== null || undefined}>
      <div className="stage">
        <div
          className="frame"
          style={{
            background: film.look.paper,
            aspectRatio: `${width} / ${height}`,
            ['--shape' as string]: width / height,
            ['--own' as string]: film.width / film.height,
          }}
          onClick={toggle}
        >
          <div className="picture" data-fill={film.frame?.fill || undefined}>
            {all.map((it) => (
              <Scene
                over={
                  taking && (it === here || it === before)
                    ? { ...taking, goes: it === before }
                    : null
                }
                key={it.scene.id}
                film={film}
                scene={it.scene}
                shows={it === here || (taking !== null && it === before)}
                time={
                  it === here
                    ? moment - it.start + partOf(it.scene)[0]
                    : it === before
                      ? partOf(it.scene)[1] - 1 / 60
                      : 0
                }
              />
            ))}
          </div>
        </div>
      </div>
      {side === 'edit' && here && (
        <Editor
          film={film}
          scene={here.scene}
          onScene={goTo}
          onChange={(film) => {
            // Also when a scene got shorter or longer.
            stay();
            setFilm(film);
          }}
          onClose={() => setSide(null)}
        />
      )}
      {side === 'comments' && here && (
        <Comments
          film={film}
          all={all}
          here={here}
          at={moment}
          draft={draft}
          onDraft={(text) => {
            stay();
            setDraft(text);
          }}
          onSeek={seek}
          onChange={setFilm}
          onSave={keep}
          onClose={() => setSide(null)}
        />
      )}
      <div className="bar" role="toolbar" aria-label="Clip">
        <IconButton label={playing ? 'Pause' : 'Play'} shortcut="Space" onClick={toggle}>
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
        </IconButton>
        <span className="time">
          {clock(told)} <span>of {clock(end)}</span>
        </span>
        <input
          type="range"
          aria-label="Place in the clip"
          aria-valuetext={`${clock(told)}, ${here?.scene.name ?? ''}`}
          min={0}
          max={end}
          step={0.01}
          value={told}
          style={{ ['--done' as string]: `${end ? (told / end) * 100 : 0}%` }}
          onChange={(e) => seek(Number(e.target.value))}
        />
        {film.sound && (
          <IconButton
            label={quiet ? 'Sound on' : 'Sound off'}
            shortcut="M"
            onClick={() => setQuiet(!quiet)}
          >
            {quiet ? (
              <VolumeX size={18} aria-hidden="true" />
            ) : (
              <Volume2 size={18} aria-hidden="true" />
            )}
          </IconButton>
        )}
        <IconButton
          label="Change words and timing"
          pressed={side === 'edit'}
          onClick={() => setSide(side === 'edit' ? null : 'edit')}
        >
          <PencilLine size={18} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Comments"
          pressed={side === 'comments'}
          onClick={() => setSide(side === 'comments' ? null : 'comments')}
        >
          <MessageSquare size={18} aria-hidden="true" />
        </IconButton>
        <IconButton label={full ? 'Leave full screen' : 'Full screen'} shortcut="F" onClick={whole}>
          {full ? (
            <Minimize size={18} aria-hidden="true" />
          ) : (
            <Maximize size={18} aria-hidden="true" />
          )}
        </IconButton>
      </div>
    </main>
  );
}

const film = JSON.parse(holdsFilm.textContent) as Film;
kept = film;
setKit(film.look.module);
const fonts = document.createElement('style');
fonts.textContent = film.look.fonts;
document.head.append(fonts);
createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <Page first={film} />
  </TooltipProvider>,
);
