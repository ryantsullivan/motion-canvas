// The page of a clip that is exported as one HTML file, built on its own into dist/player/player.html. The
// engine puts the clip in it (`crates/motion-canvas/src/web_page.rs`).
import { oneFile } from './one-file.ts';

const shared = '../vendor/canvas-design/src/styles';

export default oneFile('player', 'main.tsx', [
  `${shared}/tokens.css`,
  `${shared}/base.css`,
  `${shared}/ui.css`,
  `${shared}/controls.css`,
  'player/player.css',
]);
