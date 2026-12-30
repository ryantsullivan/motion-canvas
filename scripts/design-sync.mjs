#!/usr/bin/env node
// Vendors the shared design system and engine into vendor/canvas-design at a tag or commit:
//
//   node scripts/design-sync.mjs <tag-or-commit>
//
// Review the diff, run `cargo test`, `pnpm check` and `node scripts/plugin.mjs notices`, then commit it. Never
// edit vendor/canvas-design by hand.
import { sync } from '../vendor/canvas-design/plugin/design-sync.mjs';

sync(new URL('..', import.meta.url));
