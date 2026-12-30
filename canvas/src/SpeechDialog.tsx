// What is done with the models for speech: the question before a download, how far it is, and what went
// wrong.
import { useRef } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton } from '@canvas/design';
import { useEditor } from './hooks';
import { Download, X } from './icons';
import type { Speaking } from './speech';

const megabytes = (bytes: number) => `${Math.ceil(bytes / 1e6)}\u00a0MB`;

const TITLES = { model: 'Download a model', captions: 'Write captions', voice: 'AI voice' };
const WORKS = {
  model: 'Downloading the model. You can close this and go on working.',
  captions: 'Listening to what is said. You can close this and go on working.',
  voice: 'Reading the script aloud. You can close this and go on working.',
};

export function SpeechDialog() {
  const [editor, { speech, speechShows }] = useEditor();
  const content = useRef<HTMLDivElement>(null);
  if (!speech) return null;
  const close = () => {
    // Work goes on, and a question that is closed is a no.
    if (speech.at === 'works') editor.set({ speechShows: false });
    else editor.speech.stop();
  };
  const on = speech.at === 'works' ? speech.on : speech.job.kind;
  return (
    <Dialog.Root open={speechShows} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          ref={content}
          className="dc-dialog mc-export"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current?.focus();
          }}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">{TITLES[on]}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="mc-export-body">
            {speech.at === 'asks' ? (
              <Asks speech={speech} />
            ) : speech.at === 'works' ? (
              <>
                <p role="status">{WORKS[speech.on]}</p>
                <div
                  className="mc-progress"
                  role="progressbar"
                  aria-label={TITLES[speech.on]}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.floor(speech.done * 100)}
                >
                  <span style={{ width: `${speech.done * 100}%` }} />
                </div>
                <div className="mc-export-actions">
                  <span className="mc-hint">{Math.floor(speech.done * 100)}%</span>
                  <Button onClick={() => editor.speech.stop()}>Stop</Button>
                </div>
              </>
            ) : (
              <>
                <p className="mc-export-problem" role="alert">
                  {speech.problem}
                </p>
                <div className="mc-export-actions">
                  <Button onClick={() => editor.speech.stop()}>Close</Button>
                  <Button variant="primary" onClick={() => void editor.speech.start(speech.job)}>
                    Try again
                  </Button>
                </div>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Asks({ speech }: { speech: Extract<Speaking, { at: 'asks' }> }) {
  const [editor] = useEditor();
  const { model, job, problem } = speech;
  const files = useRef<HTMLInputElement>(null);
  return (
    <>
      <p>
        {job.kind === 'captions'
          ? 'To write down what is said, this machine needs a speech model once.'
          : 'To read the script aloud, this machine needs a voice model once.'}{' '}
        May it be downloaded?
      </p>
      <dl className="mc-facts">
        <dt>Model</dt>
        <dd>
          {model.name}, by {model.maker}
        </dd>
        <dt>Size</dt>
        <dd>{megabytes(model.bytes)}</dd>
        <dt>From</dt>
        <dd>{new URL(model.files[0]!.url).host}</dd>
        <dt>License</dt>
        <dd>{model.licence}</dd>
      </dl>
      <p className="mc-hint">
        It works on this machine only. Your recordings and your words are not sent anywhere.
      </p>
      {problem && (
        <>
          <p className="mc-export-problem" role="alert">
            {problem}
          </p>
          <details className="mc-hint">
            <summary>Bring the files yourself</summary>
            <p>Fetch these where you can, and choose them here. Their names do not matter.</p>
            <ul>
              {model.files.map(({ url, bytes }) => (
                <li key={url}>
                  <a href={url} target="_blank" rel="noreferrer">
                    {url.split('/').at(-1)}
                  </a>
                  , {megabytes(bytes)}
                </li>
              ))}
            </ul>
            <Button size="sm" onClick={() => files.current?.click()}>
              Choose the files
            </Button>
          </details>
          <input
            ref={files}
            type="file"
            multiple
            hidden
            aria-label="The files of the model"
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = '';
              void editor.speech.take(chosen);
            }}
          />
        </>
      )}
      <div className="mc-export-actions">
        <Button onClick={() => editor.speech.stop()}>Not now</Button>
        <Button variant="primary" onClick={() => void editor.speech.download()}>
          <Download size={14} aria-hidden="true" />
          {problem ? 'Try again' : 'Get it'}
        </Button>
      </div>
    </>
  );
}
