// Writes a value as the engine writes it into the live clip, so that the same thing is the same text.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };

/** Times to the millisecond, as the files hold them. */
export const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;

export function parse<T>(text: unknown, otherwise: T): T {
  if (typeof text !== 'string') return otherwise;
  try {
    return JSON.parse(text) as T;
  } catch {
    return otherwise;
  }
}
