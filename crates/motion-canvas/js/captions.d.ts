// The types of captions.js for the preview's frame.
import type * as React from 'react';

export function linesOf(text: string, most: number): string[];
export function captionAt<T extends { at: number; until: number }>(
  cues: readonly T[],
  time: number,
): T | undefined;
export function captioned(
  Scene: React.ComponentType,
  cues: readonly { at: number; until: number; text: string }[],
  look: {
    left?: number;
    top?: number;
    width: number;
    height: number;
    font: string;
    size?: string;
    place?: string;
    color?: string;
    behind?: string;
  },
  react: Pick<typeof React, 'createElement' | 'Fragment'>,
  motion: { useTime: () => number },
): React.ComponentType;
