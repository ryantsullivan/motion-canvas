// The words that say a voice is AI-generated, in the picture. The preview's frame and the renderer both
// put them there, so nobody can export a clip without them.

const VOICE = 'AI-generated voice';

/** The label over a scene, in the corner that captions never reach. `react` is what `react` exports. */
export function labelled(Scene, { left = 0, top = 0, width, height, font }, react) {
  const { createElement: h, Fragment } = react;
  const size = Math.round(Math.min(width, height) * 0.022);
  const scene = h(Scene);
  const label = h(
    'text',
    {
      'data-fixed': '',
      x: left + width - size * 1.6,
      y: top + size * 2.4,
      fontFamily: font,
      fontSize: size,
      fontWeight: 600,
      textAnchor: 'end',
      fill: '#ffffff',
      // Readable on any picture, light or dark.
      stroke: '#101010',
      strokeWidth: Math.round(size * 0.24),
      strokeLinejoin: 'round',
      style: { paintOrder: 'stroke' },
    },
    VOICE,
  );
  return () => h(Fragment, null, scene, label);
}
