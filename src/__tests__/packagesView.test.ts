import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';

/**
 * The Packages view as it reads and as GemDB installs: it shows that work is
 * going on (the view's progress bar, a spinner on a message row, the row of
 * the thing being installed) without emptying itself to do so.
 */

const state = vi.hoisted(() => ({
  running: true,
  grailPending: false,
  mcpEnabled: false,
  projects: 'Grail\tccde366\tfalse\t/r\t1\tGrail-Kernel\n',
  /** While set, every database read waits for it. */
  gate: undefined as Promise<void> | undefined,
  /** What `gemdb.modules.deployed()` answers. */
  modules: [] as unknown[],
}));

vi.mock('../processes', () => ({
  listProcesses: () => [],
  isRunning: () => state.running,
}));

vi.mock('../grail', async () => {
  const actual = await vi.importActual<typeof import('../grail')>('../grail');
  return { ...actual, grailNeedsUpdate: () => state.grailPending };
});

vi.mock('../config', async () => {
  const actual = await vi.importActual<typeof import('../config')>('../config');
  return { ...actual, mcpEnabled: () => state.mcpEnabled };
});

vi.mock('../pythonQueries', () => ({
  oneShotPythonQuery: (source: string) => source,
  parsePythonAnswer: (raw: string) => ({ value: 'ok', output: raw }),
}));

vi.mock('../savedObjects', async () => {
  const { PROJECTS_QUERY } = await vi.importActual<typeof import('../packages')>('../packages');
  return {
    extensionQuery: async (query: string) => {
      if (state.gate) await state.gate;
      if (query === PROJECTS_QUERY) return state.projects;
      if (query.startsWith('System abortTransaction')) return 'fresh';
      return JSON.stringify({ state: 'ok', builtins: [], modules: state.modules });
    },
  };
});

const { PackagesProvider, VIEW_ID } = await import('../packagesView');
const { MESSAGES } = await import('../packages');
const { whileInstalling } = await import('../installs');

type View = InstanceType<typeof PackagesProvider>;
type Row = ReturnType<View['getChildren']>[number];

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

/** Let every pending read settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The view's top rows as text, once its read has finished. */
async function show(view: View): Promise<string[]> {
  view.getChildren();
  await settle();
  return view.getChildren().map(text);
}

function text(row: Row): string {
  const item = new PackagesProvider('/ext').getTreeItem(row);
  return [item.label, item.description].filter(Boolean).join(' · ');
}

function runtimeRows(view: View): Row[] {
  const runtime = view.getChildren().find((r) => text(r) === 'Runtime');
  return runtime ? view.getChildren(runtime) : [];
}

function icon(view: View, row: Row): string | undefined {
  return (view.getTreeItem(row).iconPath as vscode.ThemeIcon | undefined)?.id;
}

beforeEach(() => {
  vi.restoreAllMocks();
  state.running = true;
  state.grailPending = false;
  state.mcpEnabled = false;
  state.projects = 'Grail\tccde366\tfalse\t/r\t1\tGrail-Kernel\n';
  state.gate = undefined;
  state.modules = [];
});

describe('the Packages view while Grail installs', () => {
  beforeEach(() => {
    state.grailPending = true;
  });

  it("shows the view's progress bar until the install is over", async () => {
    const started = watchProgress();
    const view = new PackagesProvider('/ext');

    expect(await show(view)).toEqual([MESSAGES.installing]);
    const bars = started.filter((s) => !s.done);
    expect(bars).toHaveLength(1);
    expect(bars[0]?.options).toEqual({ location: { viewId: VIEW_ID } });

    // Asked again while still installing: the same bar, not a second one.
    view.refresh();
    await settle();
    expect(started.filter((s) => !s.done)).toHaveLength(1);

    state.grailPending = false;
    view.refresh();
    await settle();
    expect(started.every((s) => s.done)).toBe(true);
  });

  it('ends the bar if the database stops before the install finishes', async () => {
    const started = watchProgress();
    const view = new PackagesProvider('/ext');
    await show(view);

    state.running = false;
    view.refresh();
    expect(await show(view)).toEqual([MESSAGES.stopped]);
    expect(started.every((s) => s.done)).toBe(true);
  });

  it('puts a spinner beside the message', async () => {
    watchProgress();
    const view = new PackagesProvider('/ext');
    await show(view);
    expect(icon(view, view.getChildren()[0] as Row)).toBe('loading~spin');
  });
});

describe('the Packages view as it reads', () => {
  it('says it is reading, with a spinner, only before it has anything to show', () => {
    watchProgress();
    const view = new PackagesProvider('/ext');
    const first = view.getChildren();
    expect(first.map(text)).toEqual([MESSAGES.reading]);
    expect(icon(view, first[0] as Row)).toBe('loading~spin');
  });

  it('keeps its rows on screen while it reads again, with the bar running', async () => {
    const started = watchProgress();
    const view = new PackagesProvider('/ext');
    const before = await show(view);
    expect(before).toContain('Runtime');
    const finished = started.length;

    let open = (): void => {};
    state.gate = new Promise((resolve) => {
      open = resolve;
    });
    view.refresh();
    await settle();
    expect(view.getChildren().map(text)).toEqual(before);
    expect(started.slice(finished).some((s) => !s.done)).toBe(true);

    state.projects += 'Rowan\t9bef1eb33\tfalse\t/gs\t1\tRowan-Kernel\n';
    state.gate = undefined;
    open();
    await settle();
    expect(view.getChildren().map(text)).toEqual([...before, 'System']);
    expect(started.every((s) => s.done)).toBe(true);
  });
});

describe('the MCP server under Runtime', () => {
  it('is listed, greyed, when it is off in settings', async () => {
    watchProgress();
    const view = new PackagesProvider('/ext');
    await show(view);
    expect(runtimeRows(view).map(text)).toEqual([
      'Grail · ccde366',
      'MCP server · off in settings',
    ]);
  });

  it('shows a spinner on its own row while it installs, then its commit', async () => {
    watchProgress();
    state.mcpEnabled = true;
    const view = new PackagesProvider('/ext');
    await show(view);

    let finish = (): void => {};
    const install = whileInstalling(
      'mcp',
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    view.refresh();
    await settle();
    const [, mcp] = runtimeRows(view);
    expect(text(mcp as Row)).toBe('MCP server · installing…');
    expect(icon(view, mcp as Row)).toBe('loading~spin');

    state.projects += 'Mcp\t7ab1067\tfalse\t/m\t1\tMcp-Core\n';
    finish();
    await install;
    view.refresh();
    await settle();
    expect(runtimeRows(view).map(text)).toEqual(['Grail · ccde366', 'MCP server · 7ab1067']);
  });
});

describe('a package whose own module is deployed', () => {
  /** shop/__init__.py matches; shop.models was edited in the database; shop.old's file is gone. */
  function deployShop(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgview-'));
    const dir = path.join(root, 'shop');
    fs.mkdirSync(dir);
    const init = path.join(dir, '__init__.py');
    fs.writeFileSync(init, 'NAME = "shop"\n');
    const module = (name: string, file: string, source: string, edits: unknown[] = []) => ({
      app: null,
      name,
      path: file,
      fingerprint: '1',
      source,
      dirty: false,
      builtin: false,
      edits,
    });
    state.modules = [
      module('shop', init, 'NAME = "shop"\n'),
      module('shop.models', path.join(dir, 'models.py'), 'RATE = 4\n', [
        { kind: 'changed', name: 'RATE', old: 'RATE = 4', new: null },
      ]),
      module('shop.old', path.join(dir, 'old.py'), 'X = 1\n'),
    ];
    return root;
  }

  async function shopRow(view: View): Promise<Row> {
    const [app] = await show(view).then(() => view.getChildren());
    const shop = view.getChildren(app).find((r) => text(r).startsWith('shop'));
    if (!shop) throw new Error('no shop row');
    return shop;
  }

  it('shows the most urgent status beneath it on its icon', async () => {
    deployShop();
    watchProgress();
    const view = new PackagesProvider('/ext');
    expect(icon(view, await shopRow(view))).toBe('edit');
  });

  it('keeps its own status in its text, and says in its tooltip what is beneath it', async () => {
    deployShop();
    watchProgress();
    const view = new PackagesProvider('/ext');
    const shop = await shopRow(view);
    const item = view.getTreeItem(shop);
    expect(String(item.description)).not.toMatch(/edited|not found/);
    expect((item.tooltip as vscode.MarkdownString).value).toContain(
      'Beneath it: 1 edited in the database, 1 file not found.',
    );
  });
});
