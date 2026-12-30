import { typesIn } from '@canvas/design';
import { useSyncExternalStore } from 'react';
import type { Editor } from './editor';

/** How long the controls stay after the pointer has moved, in milliseconds. */
const STAYS = 2000;

/** Show the controls while the pointer moves, for as long as it fills the screen. */
function wakes(screen: HTMLElement) {
  let timer: ReturnType<typeof setTimeout>;
  const wake = () => {
    screen.dataset.awake = '';
    clearTimeout(timer);
    timer = setTimeout(() => delete screen.dataset.awake, STAYS);
  };
  const over = () => {
    if (document.fullscreenElement) return;
    clearTimeout(timer);
    delete screen.dataset.awake;
    screen.removeEventListener('pointermove', wake);
    screen.removeEventListener('pointerdown', wake);
    document.removeEventListener('fullscreenchange', over);
    // The keys were for the whole screen, and go on with the scene.
    if (!typesIn(document.activeElement))
      document.getElementById('mc-frame')?.focus({ preventScroll: true });
  };
  screen.addEventListener('pointermove', wake);
  screen.addEventListener('pointerdown', wake);
  document.addEventListener('fullscreenchange', over);
  wake();
}

/** Play it on the whole screen, with nothing over it, or go back from there. */
export function watch(editor: Editor) {
  if (document.fullscreenElement) return void document.exitFullscreen();
  editor.select([]);
  const screen = document.querySelector<HTMLElement>('.mc-preview');
  screen?.requestFullscreen().then(
    () => {
      wakes(screen);
      editor.play();
    },
    () => editor.say('This browser does not let a page fill the screen.'),
  );
}

/** Watch it from any view: the preview comes first, which only the scenes have. */
export function present(editor: Editor) {
  editor.view('scenes');
  const until = performance.now() + 1000;
  const start = () => {
    if (document.querySelector('.mc-preview')) watch(editor);
    else if (performance.now() < until) requestAnimationFrame(start);
  };
  start();
}

/** Whether it fills the screen now. */
export const useWatching = () =>
  useSyncExternalStore(
    (changed) => {
      document.addEventListener('fullscreenchange', changed);
      return () => document.removeEventListener('fullscreenchange', changed);
    },
    () => document.fullscreenElement !== null,
  );

/** Show the page again, for something that opens beside the clip. */
export function leaveScreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
}
