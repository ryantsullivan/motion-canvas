// The clip that was just made from a template, told from the page of all clips to the clip's own page. A
// store that is blocked only costs the sentence it is for.
const KEY = 'motion-canvas.began';

export const began = {
  keep(path: string) {
    try {
      sessionStorage.setItem(KEY, path);
    } catch {
      // See above.
    }
  },
  /** Whether it was this one. It is so only once. */
  take(path: string): boolean {
    try {
      const mine = sessionStorage.getItem(KEY) === path;
      if (mine) sessionStorage.removeItem(KEY);
      return mine;
    } catch {
      return false;
    }
  },
};
