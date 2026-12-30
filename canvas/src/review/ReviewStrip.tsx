// Under the frame while suggestions wait: how many, the way from one to the next, before and after, and
// taking them or not.
import { Button, IconButton, LabelButton, REVIEW_KEYS, ReviewBar } from '@canvas/design';
import { useEditor, useReview } from '../hooks';
import { Check, Columns2, X } from '../icons';
import { ALL } from './review';
import { Rewritten } from './Rewritten';
import { rewritten } from './suggestions';

const named = (count: number) => (count === 1 ? '1 suggestion' : `${count} suggestions`);

/** That suggestions wait, in a place that takes nothing from the scene when they come. */
export function SuggestionsWait() {
  const [review, { suggestions, seen }] = useReview();
  const count = suggestions.length;
  if (!count || seen !== null) return null;
  return (
    <span className="mc-strip-waits" role="group" aria-label="Suggestions wait">
      <span className="dc-suggestion-dot" aria-hidden="true" />
      <span>
        {count} <span className="mc-strip-word">{count === 1 ? 'suggestion' : 'suggestions'}</span>
      </span>
      <LabelButton
        size="sm"
        variant="primary"
        label={count === 1 ? 'Show it' : 'Go through them'}
        shortcut="Shift-S"
        onClick={() => review.go(1)}
      />
    </span>
  );
}

/** Why Claude suggests what shows, with the words that no frame shows. In a low window they go beside it. */
function SuggestionWhy() {
  const [review, { suggestions, seen }] = useReview();
  const one = suggestions.find((s) => s.id === seen);
  const all = one ? [one] : suggestions;
  const words = all.filter((s) => rewritten(s).length > 0);
  // The reason says why. What it does is told too, where the picture alone does not show it.
  const lines = one && !one.reason ? [] : all.flatMap((s) => review.says(s, false, false));
  return (
    <div className="mc-why" data-words={words.length + lines.length > 0 || undefined}>
      <p className="mc-strip-why">
        <span className="dc-suggestion-dot" aria-hidden="true" />
        <span>
          <b>AI</b> {one ? one.reason || review.says(one).join('. ') : 'All suggestions together.'}
          {one?.problem && ` This cannot be accepted. ${one.problem}`}
        </span>
      </p>
      {words.length + lines.length > 0 && (
        <div
          className="mc-strip-words"
          role="group"
          aria-label={words.length ? 'Other words' : 'What it does'}
          tabIndex={0}
        >
          {lines.length > 0 && (
            <ul>
              {lines.map((line, n) => (
                <li key={n}>{line.replace(/(\d) s\b/g, '$1\u00a0s')}</li>
              ))}
            </ul>
          )}
          {words.map((suggestion) => (
            <Rewritten key={suggestion.id} suggestion={suggestion} />
          ))}
        </div>
      )}
    </div>
  );
}

/** That Claude suggests something for a scene, or for the clip, in the view that has its words. */
export function Suggested({ scene, view }: { scene?: string; view: 'storyboard' | 'script' }) {
  const [review, { suggestions }] = useReview();
  const written = suggestions.find((s) =>
    rewritten(s).some((words) => words.view === view && words.scene === scene),
  );
  // The storyboard tells of the picture too.
  const drawn = view === 'storyboard' && scene !== undefined;
  const one = written ?? suggestions.find((s) => drawn && s.scenes.includes(scene));
  if (!one) return null;
  return (
    <p className="mc-suggested">
      <span className="dc-suggestion-dot" aria-hidden="true" />
      <span>The AI suggests {written ? 'other words' : 'a change'}</span>
      <Button size="sm" variant="ghost" onClick={() => review.look(one.id)}>
        Show it
      </Button>
    </p>
  );
}

/** The suggestion that is looked at: what it is about, and what can be done with it. */
export function SeenSuggestion() {
  const [, { suggestions, seen }] = useReview();
  if (!suggestions.length || seen === null) return null;
  return (
    <div className="mc-seen" role="region" aria-label="The suggestion that shows">
      <SuggestionWhy />
      <ReviewStrip />
    </div>
  );
}

function ReviewStrip() {
  const [editor] = useEditor();
  const [review, state] = useReview();
  const { suggestions, seen, version, beside, together } = state;
  if (seen === null) return null;
  const count = suggestions.length;
  const at = suggestions.findIndex((s) => s.id === seen);
  const one = suggestions[at];
  const off = !editor.connected || state.settling;
  // Some can no longer be taken.
  const fit = suggestions.filter((s) => !s.problem).length;
  /** Settling one can take its button away, and the keys go back to the scene. */
  const settle = (accept: boolean, which: string) => {
    document.getElementById('mc-frame')?.focus();
    void review.decide(accept, which);
  };
  return (
    <div className="mc-strip">
      <ReviewBar
        count={at < 0 ? named(count) : `${at + 1} of ${count}`}
        onPrevious={() => review.go(-1)}
        onNext={() => review.go(1)}
        previousShortcut={REVIEW_KEYS.previous}
        nextShortcut={REVIEW_KEYS.next}
      >
        <>
          {count > 1 && one && (
            <LabelButton
              size="sm"
              variant="ghost"
              label="Show all at once"
              disabled={!together}
              onClick={() => review.look(ALL)}
            />
          )}
          <div className="dc-mode-switch" role="group" aria-label="Which version shows">
            {(['before', 'after'] as const).map((which) => (
              <button
                key={which}
                type="button"
                className="dc-mode-item"
                data-state={version === which ? 'on' : 'off'}
                aria-pressed={version === which}
                disabled={!!one?.problem || (which === 'after' && !!one && !one.after)}
                onClick={() => review.flip(which)}
              >
                {which === 'before' ? 'Before' : 'After'}
              </button>
            ))}
          </div>
          <IconButton
            label="Side by side"
            shortcut="Shift-B"
            size="sm"
            pressed={beside}
            disabled={!!one?.problem}
            onClick={() => review.sideBySide()}
          >
            <Columns2 size={16} aria-hidden="true" />
          </IconButton>
          <LabelButton
            size="sm"
            variant="primary"
            icon={<Check size={14} aria-hidden="true" />}
            label={
              one || count === 1
                ? 'Accept'
                : fit < count
                  ? `Accept ${fit} of ${count}`
                  : `Accept all ${count}`
            }
            shortcut={REVIEW_KEYS.accept}
            disabled={off || !!one?.problem || !fit}
            onClick={() => settle(true, seen)}
          />
          <LabelButton
            size="sm"
            variant="ghost"
            label={one || count === 1 ? 'Reject' : `Reject all ${count}`}
            shortcut={REVIEW_KEYS.reject}
            disabled={off}
            onClick={() => settle(false, seen)}
          />
          <IconButton
            label="Back to the clip as it is"
            shortcut="Escape"
            size="sm"
            onClick={() => review.look(null)}
          >
            <X size={16} aria-hidden="true" />
          </IconButton>
        </>
      </ReviewBar>
    </div>
  );
}
