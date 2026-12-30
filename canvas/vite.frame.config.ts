// The page that plays the scenes, in a sandboxed frame, built on its own into dist/frame/frame.html. The frame
// has no origin and may ask nothing of the network, so everything it needs is in this one file; the
// page sends it the kit and the scenes.
import { oneFile } from './one-file.ts';

export default oneFile('frame', 'runtime.ts', ['frame/frame.css']);
