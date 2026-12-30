import { expect, it } from 'vitest';
import { pictures } from '../src/pictures';

it('asks for two pictures at a time, and never for one that is not wanted any more', () => {
  const asked: string[] = [];
  const came: string[] = [];
  const done = new Map<string, (came: boolean) => void>();
  const ask = pictures((url, end) => {
    asked.push(url);
    done.set(url, end);
  });
  const want = (url: string) => ask(url, () => came.push(url));
  const [, , third] = ['a', 'b', 'c', 'd', 'e'].map(want);
  expect(asked).toEqual(['a', 'b']);
  third!();
  // One that fails makes room too.
  done.get('a')!(false);
  expect(asked).toEqual(['a', 'b', 'd']);
  done.get('b')!(true);
  done.get('d')!(true);
  done.get('e')!(true);
  expect(asked).toEqual(['a', 'b', 'd', 'e']);
  expect(came).toEqual(['b', 'd', 'e']);
});
