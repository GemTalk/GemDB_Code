import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';

/**
 * The Packages view while Grail installs: it says so, and shows the view's own
 * progress bar until the install is over, so a first start does not read as a
 * view that has stopped.
 */

const state = vi.hoisted(() => ({ running: true, grailPending: true }));

vi.mock('../processes', () => ({
  listProcesses: () => [],
  isRunning: () => state.running,
}));

vi.mock('../grail', async () => {
  const actual = await vi.importActual<typeof import('../grail')>('../grail');
  return { ...actual, grailNeedsUpdate: () => state.grailPending };
});

vi.mock('../savedObjects', () => ({
  extensionQuery: () => Promise.reject(new Error('no database in a unit test')),
}));

const { PackagesProvider, VIEW_ID } = await import('../packagesView');
const { MESSAGES } = await import('../packages');

/** Each progress the view started, and whether it has finished. */
function watchProgress(): Array<{ options: unknown; done: boolean }> {
  const started: Array<{ options: unknown; done: boolean }> = [];
  vi.spyOn(vscode.window, 'withProgress').mockImplementation((options, task) => {
    const entry = { options, done: false };
    started.push(entry);
    const token = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    } as unknown as vscode.CancellationToken;
    return Promise.resolve(task({ report: () => {} }, token)).then((value) => {
      entry.done = true;
      return value;
    });
  });
  return started;
}

/** Ask the view for its rows and let its read finish. */
async function show(view: InstanceType<typeof PackagesProvider>): Promise<string[]> {
  view.getChildren();
  await vi.waitFor(() => expect(view.getChildren()[0]?.kind).not.toBeUndefined());
  await new Promise((resolve) => setTimeout(resolve, 0));
  return view.getChildren().map((row) => (row.kind === 'message' ? row.text : row.kind));
}

describe('the Packages view while Grail installs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    state.running = true;
    state.grailPending = true;
  });

  it("shows the view's progress bar until the install is over", async () => {
    const started = watchProgress();
    const view = new PackagesProvider('/ext');

    expect(await show(view)).toEqual([MESSAGES.installing]);
    expect(started).toHaveLength(1);
    expect(started[0]?.options).toEqual({ location: { viewId: VIEW_ID } });
    expect(started[0]?.done).toBe(false);

    // Asked again while still installing: the same bar, not a second one.
    view.refresh();
    await show(view);
    expect(started).toHaveLength(1);

    state.grailPending = false;
    view.refresh();
    await show(view);
    await vi.waitFor(() => expect(started[0]?.done).toBe(true));
    expect(started).toHaveLength(1);
  });

  it('ends the bar if the database stops before the install finishes', async () => {
    const started = watchProgress();
    const view = new PackagesProvider('/ext');
    await show(view);

    state.running = false;
    view.refresh();
    expect(await show(view)).toEqual([MESSAGES.stopped]);
    await vi.waitFor(() => expect(started[0]?.done).toBe(true));
  });

  it('shows no bar when nothing is installing', async () => {
    const started = watchProgress();
    state.grailPending = false;
    await show(new PackagesProvider('/ext'));
    expect(started).toHaveLength(0);
  });
});
