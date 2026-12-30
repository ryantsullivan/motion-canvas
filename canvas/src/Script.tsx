import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, ContextMenu, browserMenu, type MenuEntry } from '@canvas/design';
import { SceneCaptions } from './CaptionsView';
import { Card } from './Card';
import type { Scene } from './clip';
import { WordsField } from './Fields';
import { useEditor, useInSight } from './hooks';
import { Check, Copy, EyeOff, TriangleAlert } from './icons';
import { secondsToSay, unplaced } from './narration';
import { Suggested } from './review/ReviewStrip';
import { placeOf } from './sounds';
import { cardUrl } from './studio';
import { clock, inSeconds, lengthOf } from './timing';

/** What is said in each scene, beside its picture. */
export function Script({ groups, actions }: { groups: MenuEntry[][]; actions?: ReactNode }) {
  const [editor, state] = useEditor();
  const { clip } = state;
  const { scenes, narration, script } = clip;
  const list = useRef<HTMLOListElement>(null);
  useInSight(list, state.scene);
  const [copied, setCopied] = useState(false);
  const said = scenes.flatMap(({ id, hidden }) => (!hidden && narration[id]) || []);
  const blank = !scenes.some(({ id }) => narration[id]);
  const fromCards = Object.fromEntries(
    scenes.flatMap(({ id, words }) => (words ? [[id, words]] : [])),
  );
  const lost = useMemo(
    () =>
      unplaced(
        script,
        scenes.map(({ id }) => id),
      ),
    [script, scenes],
  );
  return (
    <section className="mc-script" aria-label="Script" data-region tabIndex={-1}>
      <header className="mc-script-head">
        <div>
          <h2>Script</h2>
          <p className="mc-hint">
            {blank
              ? 'What somebody says while the clip plays, scene by scene.'
              : `About ${rounded(secondsToSay(said.join(' ')))} to say, in a clip of ${inSeconds(lengthOf(scenes))}.`}
          </p>
        </div>
        <div className="mc-script-actions">
          {actions}
          <Button
            size="sm"
            disabled={!said.length}
            onClick={() =>
              void navigator.clipboard.writeText(said.join('\n\n')).then(
                () => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                },
                () =>
                  editor.say(
                    'The script could not be copied. Your browser does not allow it.',
                    true,
                  ),
              )
            }
          >
            {copied ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Copy size={14} aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy script'}
          </Button>
        </div>
      </header>
      {blank && Object.keys(fromCards).length > 0 && (
        <div className="mc-script-offer">
          <p>Begin with what the cards of the storyboard say, and make it sound like you.</p>
          <Button
            size="sm"
            disabled={!editor.editable}
            onClick={() => editor.setNarration(fromCards)}
          >
            Start from the storyboard
          </Button>
        </div>
      )}
      {lost && (
        <div className="mc-script-offer" role="note">
          <p>These words in the script belong to no scene:</p>
          <blockquote>{lost}</blockquote>
        </div>
      )}
      <ol ref={list}>
        {scenes.map((scene, index) => (
          <Row
            key={scene.id}
            scene={scene}
            start={lengthOf(scenes.slice(0, index))}
            groups={groups}
          />
        ))}
      </ol>
    </section>
  );
}

const half = (seconds: number) => Math.max(0.5, Math.ceil(seconds * 2 - 0.001) / 2);
const rounded = (seconds: number) => inSeconds(half(seconds));

function Row({
  scene: { id, name, seconds, hidden },
  start,
  groups,
}: {
  scene: Scene;
  /** Seconds from the start of the clip. */
  start: number;
  groups: MenuEntry[][];
}) {
  const [editor, state] = useEditor();
  const { clip, scene, cards, claude, marked } = state;
  const said = clip.narration[id] ?? '';
  // How long it takes is only a guess until someone has said it.
  const voices = clip.audio.filter(
    (cue) => cue.kind === 'narration' && cue.scene === id && !cue.muted,
  );
  const spoken = voices.length > 0;
  // In a scene that is left out it is never heard, and has no place.
  const ends = voices
    .map((cue) => placeOf(cue, clip, state.mix))
    .flatMap((place) => (place ? [place.start + place.length - start] : []));
  const last = Math.max(0, ...ends);
  const needs = half(spoken ? last : secondsToSay(said));
  // The engine's check lets a voice end as late as this too.
  const short = said !== '' && (spoken ? last > seconds + 0.3 : needs > seconds);
  return (
    <ContextMenu label={name} groups={groups} onOpen={() => editor.goToScene(id)}>
      <li
        className="mc-said"
        data-scene={id}
        aria-current={id === scene || undefined}
        data-hidden={hidden || undefined}
        data-claude={claude?.scene === id || marked?.scene === id || undefined}
        onPointerDown={() => editor.goToScene(id)}
        onFocus={() => editor.goToScene(id)}
      >
        <button
          type="button"
          className="mc-said-picture"
          style={{ '--shape': clip.width / clip.height } as React.CSSProperties}
          aria-label={`Show ${name} in the scenes`}
          onClick={() => {
            editor.goToScene(id);
            editor.view('scenes');
          }}
        >
          <Card
            url={cards[id] && cardUrl(editor.path, id, cards[id])}
            shape={clip.width / clip.height}
          />
        </button>
        <div className="mc-said-words">
          <header>
            <h3>{name}</h3>
            <span>
              {hidden ? (
                <>
                  <EyeOff size={12} aria-hidden="true" /> Left out of the clip
                </>
              ) : (
                `${clock(start)} to ${clock(start + seconds)}`
              )}
            </span>
          </header>
          <div {...browserMenu}>
            <WordsField
              label={`Narration of ${name}`}
              prose
              value={said}
              placeholder="Nobody speaks here. Type what should be said."
              disabled={!editor.editable}
              onChange={(words) => editor.setNarration({ [id]: words })}
            />
          </div>
          <Suggested scene={id} view="script" />
          {said && (!spoken || short) && (
            <p className="mc-said-time" data-short={short || undefined}>
              {short && <TriangleAlert size={14} aria-hidden="true" />}
              <span>
                {spoken
                  ? `The voice goes on after this scene of ${inSeconds(seconds)} ends.`
                  : `About ${inSeconds(needs)} to say, in a scene of ${inSeconds(seconds)}.`}
              </span>
              {short && (
                <Button
                  size="sm"
                  disabled={!editor.editable}
                  onClick={() => editor.setScene(id, { seconds: needs })}
                >
                  Make the scene {inSeconds(needs)}
                </Button>
              )}
            </p>
          )}
          <div className="mc-said-captions" {...browserMenu}>
            <SceneCaptions scene={id} plain />
          </div>
        </div>
      </li>
    </ContextMenu>
  );
}
