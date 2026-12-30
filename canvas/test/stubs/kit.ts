// The look of a clip in a test, in place of the kit's.
export const color = new Proxy({} as Record<string, string>, {
  get: (_, name) => `#${String(name)}`,
});
export const chart = ['#one', '#two', '#three', '#four', '#five'];
export const font = { sans: 'Sans', serif: 'Serif', mono: 'Mono' };
export const theme = 'light';
