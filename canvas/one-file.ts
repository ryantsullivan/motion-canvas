// Puts a script, its styles and its page into one HTML file that loads nothing.
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** `name` is the folder of the page and the name of its files. `styles` are paths from this folder. */
export function oneFile(name: string, script: string, styles: string[]) {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const plugin: Plugin = {
    name: 'one-file',
    generateBundle(_, bundle) {
      const [file, chunk] = Object.entries(bundle)[0]!;
      if (chunk.type !== 'chunk') throw new Error(`The page "${name}" has no script.`);
      delete bundle[file];
      // Nothing in the script may read as the end of its own tag.
      const code = chunk.code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
      const source = read(`${name}/${name}.html`)
        .replace('%CSS%', () => styles.map(read).join('\n'))
        .replace('%SCRIPT%', () => code);
      this.emitFile({ type: 'asset', fileName: `${name}.html`, source });
    },
  };
  return defineConfig({
    plugins: [plugin],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: `dist/${name}`,
      emptyOutDir: true,
      rollupOptions: { input: `${name}/${script}`, output: { format: 'iife' } },
    },
  });
}
