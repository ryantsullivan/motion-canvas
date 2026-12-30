// What `@chart` imports besides React. The engine and the preview hand it these when a scene runs.
declare module '@motion' {
  export * from '@canvas/design/motion/scene';
}
declare module '@kit' {
  export const color: Record<string, string>;
  export const chart: string[];
  export const font: { sans: string; serif: string; mono: string };
  export const theme: 'light' | 'dark';
}
declare module '@data' {
  /** The clip's rows, by the name of their file in `data/`. See `Rows` in `rows.ts`. */
  export const tables: Record<string, unknown>;
  /** The clip's diagrams, by the name of their file in `media/`. See `Drawing` in `diagram.tsx`. */
  export const drawings: Record<string, unknown>;
}
