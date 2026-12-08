/**
 * What GemDB is installing into the database right now. Grail and the MCP
 * server each install through one function (`installGrail`, `installMcp`),
 * which runs inside `whileInstalling`, so a view can show the work as it
 * happens rather than only learn afterwards that something changed.
 *
 * No `vscode` here: the installers are also bundled into the GemDB Shell, whose
 * `vscode` stand-in (`cliVscode.ts`) has no `EventEmitter`.
 */
export type Installable = 'grail' | 'mcp';

const active = new Set<Installable>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of [...listeners]) listener();
}

/** Called when an install starts, and again when it settles, whichever way it went. */
export function onDidChangeInstalls(listener: () => void): { dispose(): void } {
  listeners.add(listener);
  return { dispose: () => listeners.delete(listener) };
}

export function isInstalling(what: Installable): boolean {
  return active.has(what);
}

/** Run `work` as the install of `what`: installing from now until it settles. */
export async function whileInstalling<T>(what: Installable, work: () => Promise<T>): Promise<T> {
  active.add(what);
  changed();
  try {
    return await work();
  } finally {
    active.delete(what);
    changed();
  }
}
