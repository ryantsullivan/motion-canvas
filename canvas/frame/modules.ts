// What a scene imports. The frame loads nothing, so React and the time come from this script, and the
// kit, the pictures and the rows from what the page sent, each as a small module of its own.
import * as React from 'react';
import * as Jsx from 'react/jsx-runtime';
import * as Motion from '@canvas/design/motion/scene';
import { parse } from 'es-module-lexer/js';
// The same file as in the engine, so that a chart is the same in the video.
import charts from '../../crates/motion-canvas/js/charts.js?raw';

const SHARED: Record<string, object> = {
  react: { ...React },
  'react/jsx-runtime': { ...Jsx },
  '@motion': { ...Motion },
};

const HELD = '__shared';
Object.defineProperty(globalThis, HELD, { value: SHARED });

const moduleOf = (code: string) =>
  URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));

const shared = new Map(
  Object.entries(SHARED).map(([name, module]) => {
    const names = Object.keys(module).filter(
      (n) => n !== 'default' && /^[A-Za-z_$][\w$]*$/.test(n),
    );
    const url = moduleOf(
      `const m = globalThis.${HELD}[${JSON.stringify(name)}];\n` +
        `export default m;\nexport const { ${names.join(', ')} } = m;\n`,
    );
    return [name, url];
  }),
);

let kit = '';
export function setKit(code: string) {
  URL.revokeObjectURL(kit);
  kit = moduleOf(code);
}

/** Load a scene's compiled code. A blob has no folder, so each import is pointed at its module. */
export async function load(
  code: string,
  pictures: Record<string, string>,
  modules: Record<string, string>,
): Promise<{ default: React.ComponentType }> {
  const mine = new Map<string, string>();
  const own = (name: string, text: string) => {
    const url = moduleOf(text);
    mine.set(name, url);
    return url;
  };
  const urlOf = (name: string): string | undefined => {
    if (name === '@kit') return kit;
    const made = mine.get(name) ?? shared.get(name);
    if (made) return made;
    if (Object.hasOwn(pictures, name))
      return own(name, `export default ${JSON.stringify(pictures[name])};`);
    // Rows and charts import others in turn, and never each other in a circle.
    if (Object.hasOwn(modules, name)) return own(name, pointed(modules[name]!));
    return name === '@chart' ? own(name, pointed(charts)) : undefined;
  };
  const pointed = (text: string): string => {
    let out = '';
    let from = 0;
    for (const { n: name, s, e } of parse(text)[0]) {
      if (name === undefined) continue;
      const url = urlOf(name);
      if (!url) throw new Error(`Nothing can be imported from "${name}".`);
      out += text.slice(from, s) + url;
      from = e;
    }
    return out + text.slice(from);
  };
  try {
    // The name of the scene itself, which nothing imports.
    return (await import(/* @vite-ignore */ own('', pointed(code)))) as {
      default: React.ComponentType;
    };
  } finally {
    mine.forEach((url) => URL.revokeObjectURL(url));
  }
}
