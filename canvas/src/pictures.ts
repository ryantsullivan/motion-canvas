// The pictures of scenes. The engine draws each one, which takes it a while, and a browser keeps only
// six requests to one address open. Asked for all at once, they would hold up everything else, undo
// included. So they come a few at a time, and one that is not wanted any more is never asked for.

const TOGETHER = 2;

/** Load a picture, and say when it came or failed. */
export type Load = (url: string, done: (came: boolean) => void) => void;

const byImage: Load = (url, done) => {
  const image = new Image();
  image.onload = () => done(true);
  image.onerror = () => done(false);
  image.src = url;
};

export function pictures(load: Load = byImage) {
  const waiting = new Set<{ url: string; came: () => void }>();
  let open = 0;
  const next = () => {
    for (const want of waiting) {
      if (open >= TOGETHER) return;
      waiting.delete(want);
      open++;
      load(want.url, (came) => {
        open--;
        if (came) want.came();
        next();
      });
    }
  };
  /** Ask for a picture. What comes back takes the wish back, for as long as it waits. */
  return (url: string, came: () => void) => {
    const want = { url, came };
    waiting.add(want);
    next();
    return () => void waiting.delete(want);
  };
}

export const askPicture = pictures();
