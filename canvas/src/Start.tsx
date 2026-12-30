// What stands where there is nothing yet: the ways to go on, as buttons that do them.
import { useEffect, useState } from 'react';
import { FirstSteps, offer, type Command } from '@canvas/design';
import { Brief } from './Brief';
import { choose } from './filming';
import { useEditor, useReview } from './hooks';
import { ImagePlus, LayoutGrid, Plus, Sparkles } from './icons';
import { goesToClaude } from './review/threads';
import * as studio from './studio';

const clay = <Sparkles size={16} aria-hidden="true" className="mc-clay" />;

/** A clip with no scenes. */
export function Start({ onAdd }: { onAdd: () => void }) {
  const [editor, state] = useEditor();
  const [, { threads }] = useReview();
  const { title } = state.clip;
  const [decks, setDecks] = useState(false);
  useEffect(() => {
    // Without an answer there is no word of them.
    studio.decks().then(
      ({ decks }) => setDecks(decks.length > 0),
      () => {},
    );
  }, []);
  // The clip that comes of it is this one, with its title.
  const fill = () => location.assign(`./?${new URLSearchParams({ over: editor.path, title })}`);
  // It was asked for already, and its scenes come one after another.
  const asked = threads.some((t) => t.status === 'open' && !t.anchor.scene && goesToClaude(t));
  const byHand = [
    offer('first.scene', 'Add a scene', onAdd, {
      icon: <Plus size={16} aria-hidden="true" />,
      enabled: editor.editable,
    }),
    offer('first.files', 'Add videos or photos', () => choose(editor, 'new'), {
      icon: <ImagePlus size={16} aria-hidden="true" />,
      enabled: editor.editable,
    }),
  ];
  // A template only fills a clip that nothing was said about.
  if (!threads.length)
    byHand.push(
      offer('first.template', `Start from a template${decks ? ' or a deck' : ''}`, fill, {
        icon: <LayoutGrid size={16} aria-hidden="true" />,
      }),
    );
  return (
    <section className="mc-start" aria-label="Begin" data-region tabIndex={-1}>
      {asked ? (
        <div className="mc-first-draft" data-asked role="status">
          <h2>Your first draft was asked for</h2>
          <p>
            Its scenes appear here one after another. The comment on the right says where it stands,
            and you can add to it there.
          </p>
        </div>
      ) : (
        <Brief />
      )}
      <FirstSteps where="instead" title="Or begin it yourself" commands={byHand}>
        You can also drop videos and photos here, or record your screen.
      </FirstSteps>
    </section>
  );
}

/** A scene that nothing is drawn in. */
export function Undrawn({
  name,
  picture,
  insert,
}: {
  name: string;
  picture?: string;
  insert: Command[];
}) {
  const [editor] = useEditor();
  const [review] = useReview();
  return (
    <div className="mc-unbuilt">
      <FirstSteps
        where="instead"
        title={name}
        commands={[
          offer(
            'first.draw',
            'Ask AI to draw it',
            () =>
              review.ask(picture ? `Draw this scene: ${picture}` : 'Draw this scene. It shows '),
            { icon: clay, enabled: editor.connected },
          ),
          // What it is about is plain here, and the frame can be narrow.
          ...insert.map((c) => ({ ...c, title: c.title.replace(' to this scene', '') })),
        ]}
      >
        {picture ?? 'Nothing is drawn in this scene yet.'}
      </FirstSteps>
    </div>
  );
}
