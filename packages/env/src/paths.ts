import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

let cachedRoot: string | undefined;

/** The pnpm workspace root when running from a checkout, otherwise the working directory. */
export function projectRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return (cachedRoot = dir);
    const parent = dirname(dir);
    if (parent === dir) return (cachedRoot = process.cwd());
    dir = parent;
  }
}

/** Resolves a relative path against the project root, so every package agrees on `.data/`. */
export function resolveFromRoot(path: string): string {
  return isAbsolute(path) ? path : resolve(projectRoot(), path);
}
