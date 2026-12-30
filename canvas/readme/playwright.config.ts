import base from '../playwright.config';

/** Takes the pictures of the README. See `pictures.ts`. */
export default {
  ...base,
  testDir: '.',
  testMatch: 'pictures.ts',
  timeout: 90_000,
  use: {
    ...base.use,
    launchOptions: {
      ...base.use?.launchOptions,
      // With a pretended sharp display, Chromium draws a frame in a process of its own at half its
      // size. A real sharp display does not have this.
      args: [
        '--disable-site-isolation-trials',
        // The browser's own pretended microphone.
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
    deviceScaleFactor: 2,
  },
};
