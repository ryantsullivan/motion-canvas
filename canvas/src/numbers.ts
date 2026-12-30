// The numbers that the code of an element says.
import type { Element } from './studio';

export const plain = (element: Element, name: string): unknown => {
  const setting = element.props[name];
  return setting && 'value' in setting ? setting.value : undefined;
};

/** Whether its code says a number itself, or leaves it out where nothing else can bring one. */
export const says = (element: Element, name: string): boolean =>
  element.props[name] ? numberOf(element, name) !== undefined : !element.spread;

/** A number that the code says, or what stands for it when it says nothing. Undefined when code works it out. */
export function numberOf(element: Element, name: string, otherwise = 0): number | undefined {
  if (!element.props[name]) return otherwise;
  const value = plain(element, name);
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}
