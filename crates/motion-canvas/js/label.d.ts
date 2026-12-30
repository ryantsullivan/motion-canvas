// The types of label.js for the preview's frame.
import type * as React from 'react';

export function labelled(
  Scene: React.ComponentType,
  look: { left?: number; top?: number; width: number; height: number; font: string },
  react: typeof React,
): React.ComponentType;
