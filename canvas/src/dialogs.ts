// How the dialogs of this page begin.

/** The dialog itself has the keys first. On its Close button they would open the hint of that button, which
 * takes the first press of Escape for itself. */
export const beginDialog = (e: Event) => {
  e.preventDefault();
  (e.currentTarget as HTMLElement).focus();
};
