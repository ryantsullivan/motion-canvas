import { describe, expect, it } from 'vitest';
import { pastedText } from '../src/adding';

const frame = { width: 1920, height: 1080 };
const wide = (words: string, size: number) => words.length * size * 0.5;
const paste = (text: string) => pastedText('text', text, frame, () => 0, wide);
const sizeOf = (code: string) => Number(/fontSize=\{(\d+)\}/.exec(code)![1]);

describe('pasted words', () => {
  it('keep their lines', () => {
    const { code, cut } = paste('One\n\nTwo & {3}');
    expect(code).toContain('>One<tspan');
    expect(code).toContain('Two &#38; &#123;3&#125;</tspan>');
    expect([sizeOf(code), cut]).toEqual([44, false]);
  });
  it('are broken where the frame ends', () => {
    const { code } = paste('several words '.repeat(30).trim());
    expect(code).toContain('data-wrap={1536}');
    expect(code).toContain('data-soft="true"');
    expect(sizeOf(code)).toBe(44);
  });
  it('get smaller letters for an address that is too wide', () => {
    const { code } = paste(`https://acme.example/${'a'.repeat(130)}`);
    expect(151 * sizeOf(code) * 0.5).toBeLessThan(1920);
  });
  it('are cut where the frame has no more room, and say so', () => {
    const { code, cut } = paste(Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n'));
    expect(cut).toBe(true);
    const lines = code.match(/<tspan/g)!.length + 1;
    expect(lines * 1.2 * sizeOf(code)).toBeLessThan(1080);
  });
});
