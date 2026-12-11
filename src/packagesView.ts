import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { isExternalDatabase, mcpEnabled } from './config';
import { grailLabel, grailNeedsUpdate, onDidAttemptGrailInstall } from './grail';
import { isInstalling, onDidChangeInstalls } from './installs';
import { mcpLabel } from './mcp';
import { installedGrailStamp, installedMcpStamp, mcpRouterStatePath } from './paths';
import { errorMessage, log } from './log';
import {
  DEPLOYED_QUERY,
  DeployedAnswer,
  DeployedModule,
  LoadedNode,
  LoadedProject,
  MESSAGES,
  ModuleStatus,
  PackageNode,
  PROJECTS_QUERY,
  RuntimeState,
  buildTree,
  editsSummary,
  hasFile,
  loadedGroups,
  parseDeployed,
  parseProjects,
  projectRoot,
  shortPath,
  statusOf,
  statusText,
  URGENCY,
} from './packages';
import { isRunning, listProcesses } from './processes';
import { oneShotPythonQuery, parsePythonAnswer } from './pythonQueries';
import { extensionQuery } from './savedObjects';

/**
 * The Packages view: what Python is deployed in the database, by app, project
 * and module, and how each module stands against its file (docs/packages.md,
 * step 5); then, collapsed, the Rowan projects loaded under it: Runtime (what
 * GemDB installs, Grail and the MCP server) and System (what came with the
 * engine). Read-only: it opens files, shows the source a module was built
 * from, and compares the two, and deploys nothing.
 *
 * It reads `gemdb.modules.deployed()` in the extension's own session, queued
 * with the other views' reads there (`extensionQuery`: a session runs one
 * evaluation at a time), after an abort so it sees what is committed now. It
 * reads at the moments what is deployed can change, never on a timer: when it
 * is shown, when the database starts or stops, when Grail finishes installing,
 * after a notebook cell, when a GemDB terminal (the Shell, a file run) closes,
 * and when the MCP server starts or stops. Whether a file has changed is the
 * extension's own comparison of the file with the source the database holds,
 * so saving a file, or coming back to the window after editing elsewhere,
 * re-colours the view without asking the database anything.
 */

export const VIEW_ID = 'gemdbPackages';
export const DEPLOYED_SCHEME = 'gemdb-deployed';

type Row = PackageNode | LoadedNode | { kind: 'message'; text: string };

/** The deployed source of `module` as a read-only document. */
export function deployedUri(module: DeployedModule): vscode.Uri {
  return vscode.Uri.from({
    scheme: DEPLOYED_SCHEME,
    path: `/${module.app ?? 'Default'}/${module.name}.py`,
  });
}

const ICON: Record<ModuleStatus, [string, string | undefined]> = {
  edited: ['edit', 'gitDecoration.modifiedResourceForeground'],
  changed: ['diff-modified', 'gitDecoration.modifiedResourceForeground'],
  unreadable: ['warning', 'problemsWarningIcon.foreground'],
  nofile: ['circle-slash', undefined],
  matches: ['pass', 'testing.iconPassed'],
};

function statusIcon(status: ModuleStatus): vscode.ThemeIcon {
  const [id, color] = ICON[status];
  return new vscode.ThemeIcon(id, color ? new vscode.ThemeColor(color) : undefined);
}

/** " · file changed since deploy" for anything but a match, nothing for a match. */
function statusSuffix(status: ModuleStatus): string {
  return status === 'matches' ? '' : statusText(status, isExternalDatabase());
}

/** VS Code's own spinning icon, for a row whose work is under way. */
const SPINNER = new vscode.ThemeIcon('loading~spin');

const NOT_LOADED: Record<RuntimeState, string> = {
  off: 'off in settings',
  installing: 'installing…',
  notInstalled: 'not installed',
};

function joined(...parts: (string | undefined)[]): string {
  return parts.filter((p) => p !== undefined && p !== '').join(' · ');
}

export class PackagesProvider implements vscode.TreeDataProvider<Row> {
  private readonly emitter = new vscode.EventEmitter<Row | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private answer: DeployedAnswer | undefined;
  /** The Rowan projects loaded, as last read; undefined when they could not be read. */
  private projects: LoadedProject[] | undefined;
  private failure: string | undefined;
  private running = false;
  private tree: Row[] | undefined;
  /** What each module's file held when last read: undefined when unreadable. */
  private files = new Map<string, string | undefined>();
  private inFlight: Promise<void> | undefined;
  private stale = false;
  private readonly home = os.homedir();
  /** Grail's install is pending: asking now would hold a session the install needs. */
  private installing = false;
  /** Ends the view's progress bar for that install; undefined when none is showing. */
  private endInstallProgress: (() => void) | undefined;

  constructor(private readonly extensionPath: string) {}

  /**
   * Read the database again. What is on screen stays there while it reads,
   * with the view's progress bar running, and is replaced in place when the
   * read is back: emptying the view to say "Reading…" on every cell, install
   * and terminal close made it flicker.
   */
  refresh(): void {
    if (this.inFlight) {
      this.stale = true;
    } else if (this.tree) {
      void this.load();
    } else {
      this.emitter.fire(undefined); // nothing shown yet: the read starts when the view asks
    }
  }

  /**
   * A file was saved: if a deployed module was built from it, read it again
   * and re-colour the view. The database is not asked.
   */
  fileSaved(file: string): void {
    if (!this.files.has(file)) return;
    this.files.set(file, readText(file));
    this.rebuild();
  }

  /**
   * Coming back to the window: a deployed module's file may have been edited
   * elsewhere. Read the files again and re-colour if any changed; the database
   * is not asked.
   */
  recheckFiles(): void {
    let changed = false;
    for (const [file, text] of this.files) {
      const now = readText(file);
      if (now !== text) {
        this.files.set(file, now);
        changed = true;
      }
    }
    if (changed) this.rebuild();
  }

  /** The deployed module a document of the deployed scheme shows. */
  moduleFor(uri: vscode.Uri): DeployedModule | undefined {
    if (this.answer?.state !== 'ok') return undefined;
    return this.answer.modules.find((m) => deployedUri(m).path === uri.path);
  }

  statusOf(module: DeployedModule): ModuleStatus {
    return statusOf(module, hasFile(module) ? this.files.get(module.path as string) : undefined);
  }

  getTreeItem(row: Row): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    switch (row.kind) {
      case 'message': {
        const item = new vscode.TreeItem(row.text, None);
        item.tooltip = row.text;
        if (row.text === MESSAGES.installing || row.text === MESSAGES.reading) {
          item.iconPath = SPINNER;
        }
        return item;
      }
      case 'notLoaded': {
        const item = new vscode.TreeItem(row.label, None);
        item.description = NOT_LOADED[row.state];
        item.iconPath =
          row.state === 'installing'
            ? SPINNER
            : new vscode.ThemeIcon('package', new vscode.ThemeColor('disabledForeground'));
        item.tooltip =
          row.state === 'off'
            ? `${row.label} is not installed: it is off in settings.`
            : row.state === 'installing'
              ? `GemDB is installing ${row.label} into the database.`
              : `${row.label} is on, but not in the database yet: see the GemDB log if this lasts past the next start.`;
        return item;
      }
      case 'group': {
        const item = new vscode.TreeItem(row.label, Collapsed);
        item.iconPath = new vscode.ThemeIcon(
          row.label === 'Runtime' ? 'server-process' : 'library',
        );
        item.tooltip =
          row.label === 'Runtime'
            ? 'What GemDB installs for your Python to run on. It changes when GemDB updates.'
            : 'What came with the database engine. It changes when the engine does.';
        return item;
      }
      case 'loaded': {
        const item = new vscode.TreeItem(row.label, row.children.length ? Collapsed : None);
        const p = row.project;
        // A marker, not words, for a project changed since it was loaded, as Iceberg shows it.
        item.description = joined(
          `${p.commit || 'no commit'}${p.dirty ? ' *' : ''}`,
          row.installing ? NOT_LOADED.installing : undefined,
        );
        item.iconPath = row.installing
          ? SPINNER
          : new vscode.ThemeIcon(
              'package',
              p.dirty
                ? new vscode.ThemeColor('gitDecoration.modifiedResourceForeground')
                : undefined,
            );
        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**${p.name}**`);
        if (row.label !== p.name) md.appendMarkdown(` (${row.label})`);
        md.appendMarkdown(`\n\nLoaded from commit \`${p.commit || 'unknown'}\``);
        if (p.root) md.appendMarkdown(` at \`${p.root}\``);
        md.appendMarkdown(`\n\n${p.packages} package${p.packages === 1 ? '' : 's'}`);
        if (p.dirty) md.appendMarkdown('\n\nChanged in the database since it was loaded.');
        item.tooltip = md;
        return item;
      }
      case 'rowanPackage': {
        const item = new vscode.TreeItem(row.name, None);
        item.iconPath = new vscode.ThemeIcon('symbol-namespace');
        item.tooltip = `Rowan package ${row.name}`;
        return item;
      }
      case 'library': {
        const item = new vscode.TreeItem(row.label, row.children.length ? Collapsed : None);
        item.iconPath = new vscode.ThemeIcon(row.children.length ? 'package' : 'symbol-file');
        item.tooltip = row.path ? `${row.name}\n${row.path}` : row.name;
        if (row.path) {
          item.resourceUri = vscode.Uri.file(row.path);
          item.command = {
            command: 'vscode.open',
            title: 'Open File',
            arguments: [vscode.Uri.file(row.path)],
          };
        }
        return item;
      }
      case 'stdlib': {
        const item = new vscode.TreeItem('Python standard library', Collapsed);
        item.description = `${row.modules} modules`;
        item.iconPath = new vscode.ThemeIcon('library');
        item.tooltip = 'The Python modules that ship with Grail and are deployed in the database.';
        return item;
      }
      case 'app': {
        const item = new vscode.TreeItem(row.label, Expanded);
        item.description = joined(
          row.project ? shortPath(row.project, this.home) : undefined,
          statusSuffix(row.status),
        );
        item.iconPath = new vscode.ThemeIcon('database');
        item.tooltip = row.app
          ? `App ${row.app}`
          : 'The default namespace: modules imported without gemdb.use_namespace()';
        item.contextValue = 'gemdbPackagesApp';
        return item;
      }
      case 'project': {
        const item = new vscode.TreeItem(shortPath(row.folder, this.home), Collapsed);
        item.description = statusSuffix(row.status);
        item.iconPath = new vscode.ThemeIcon('folder');
        item.tooltip = row.folder;
        item.resourceUri = vscode.Uri.file(row.folder);
        return item;
      }
      case 'nofile': {
        const item = new vscode.TreeItem('No file', Collapsed);
        item.description = 'built from source with no file';
        item.iconPath = new vscode.ThemeIcon('circle-slash');
        return item;
      }
      case 'module': {
        const item = new vscode.TreeItem(row.label, row.children.length ? Collapsed : None);
        const module = row.module;
        if (!module) {
          item.description = statusSuffix(row.status);
          item.iconPath = new vscode.ThemeIcon('package');
          item.tooltip = `${row.name}: a package whose own module is not deployed`;
          return item;
        }
        const status = this.statusOf(module);
        item.id = `${module.app ?? ''}|${module.name}`;
        // The icon carries the most urgent status beneath a package, so a collapsed one still
        // warns; the text stays the package module's own.
        item.iconPath = statusIcon(row.status);
        item.description = joined(
          statusSuffix(status),
          hasFile(module) ? shortPath(module.path as string, this.home) : undefined,
        );
        item.tooltip = this.tooltip(module, status, this.beneath(row.children));
        const hasLocalFile = status !== 'unreadable' && status !== 'nofile';
        item.contextValue = [
          'gemdbPackagesModule',
          hasLocalFile ? 'hasFile' : '',
          status === 'changed' || (status === 'edited' && hasLocalFile) ? 'differs' : '',
        ]
          .filter(Boolean)
          .join(' ');
        // A click shows what matters most: how it differs, else the file, else what was deployed.
        item.command =
          status === 'changed' || (status === 'edited' && hasLocalFile)
            ? { command: 'gemdb.packages.compare', title: 'Compare', arguments: [row] }
            : hasLocalFile
              ? { command: 'gemdb.packages.openFile', title: 'Open File', arguments: [row] }
              : {
                  command: 'gemdb.packages.showDeployed',
                  title: 'Show Deployed',
                  arguments: [row],
                };
        return item;
      }
    }
  }

  /** The status of every deployed module beneath a package's row. */
  private beneath(children: PackageNode[]): ModuleStatus[] {
    return children.flatMap((child) =>
      child.kind === 'module'
        ? [...(child.module ? [this.statusOf(child.module)] : []), ...this.beneath(child.children)]
        : [],
    );
  }

  private tooltip(
    module: DeployedModule,
    status: ModuleStatus,
    beneath: ModuleStatus[] = [],
  ): vscode.MarkdownString {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${module.name}**`);
    if (module.app) md.appendMarkdown(` in app \`${module.app}\``);
    md.appendMarkdown('\n\n');
    if (hasFile(module)) md.appendMarkdown(`Built from \`${module.path as string}\`\n\n`);
    const what: Record<ModuleStatus, string> = {
      matches: 'The file is what is deployed.',
      changed: 'The file has changed since this was deployed: importing it again would rebuild it.',
      edited:
        'Changed in the database since it was deployed, so it no longer matches its file.' +
        (module.edits.length ? ` Edited: ${editsSummary(module.edits)}.` : ''),
      unreadable: isExternalDatabase()
        ? 'Its file is not on this machine, so it cannot be compared.'
        : 'Its file is not there any more: deleted or moved since it was deployed.',
      nofile: 'Built from source with no file.',
    };
    md.appendMarkdown(what[status]);
    const counts = URGENCY.filter((s) => s !== 'matches')
      .map((s) => [s, beneath.filter((b) => b === s).length] as const)
      .filter(([, n]) => n > 0)
      .map(([s, n]) => `${n} ${statusText(s, isExternalDatabase())}`);
    if (counts.length) md.appendMarkdown(`\n\nBeneath it: ${counts.join(', ')}.`);
    return md;
  }

  getChildren(row?: Row): Row[] {
    if (row) return row.kind === 'message' ? [] : (row.children as Row[]);
    if (this.tree) return this.tree;
    void this.load();
    return [{ kind: 'message', text: MESSAGES.reading }];
  }

  private load(): Promise<void> {
    if (!this.inFlight) {
      this.inFlight = this.read().finally(() => {
        this.inFlight = undefined;
        if (this.stale) {
          this.stale = false;
          void this.load();
        }
        this.emitter.fire(undefined);
      });
      const reading = this.inFlight;
      void vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () => reading);
    }
    return this.inFlight;
  }

  private async read(): Promise<void> {
    this.failure = undefined;
    this.running = isRunning(listProcesses());
    // The first start installs Grail after the database is up. Reading before that finishes
    // fails, and takes a session the install is using: wait for it (onDidAttemptGrailInstall).
    this.installing = this.running && grailNeedsUpdate(this.extensionPath);
    this.showInstallProgress(this.installing);
    if (!this.running || this.installing) {
      this.answer = undefined;
      this.rebuild();
      return;
    }
    try {
      // A fresh view: the session otherwise sees the database as of its last
      // transaction, and would miss a module or project committed since.
      await extensionQuery(`System abortTransaction. 'fresh' encodeAsUTF8`);
      const result = parsePythonAnswer(await extensionQuery(oneShotPythonQuery(DEPLOYED_QUERY)));
      if (result.value.startsWith('Error')) throw new Error(result.value);
      this.answer = parseDeployed(result.output);
    } catch (e) {
      this.answer = undefined;
      this.failure = errorMessage(e);
      log(`Packages: could not read what is deployed: ${this.failure}`);
    }
    try {
      this.projects = withInstalledCommits(parseProjects(await extensionQuery(PROJECTS_QUERY)));
    } catch (e) {
      this.projects = undefined;
      log(`Packages: could not read the loaded Rowan projects: ${errorMessage(e)}`);
    }
    this.files = new Map();
    if (this.answer?.state === 'ok') {
      for (const module of this.answer.modules) {
        if (hasFile(module)) this.files.set(module.path as string, readText(module.path as string));
      }
    }
    this.rebuild();
  }

  /**
   * The view's own progress bar while Grail installs, so a first start that
   * takes most of a minute reads as work, not a view that has stopped. One bar
   * per install: it ends when a read finds the install over or the database down.
   */
  private showInstallProgress(installing: boolean): void {
    if (installing && !this.endInstallProgress) {
      const over = new Promise<void>((resolve) => {
        this.endInstallProgress = resolve;
      });
      void vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () => over);
    } else if (!installing && this.endInstallProgress) {
      this.endInstallProgress();
      this.endInstallProgress = undefined;
    }
  }

  /** Arrange what was read into rows, with each file as last read. */
  private rebuild(): void {
    if (!this.running) {
      this.tree = [{ kind: 'message', text: MESSAGES.stopped }];
    } else if (this.installing) {
      this.tree = [{ kind: 'message', text: MESSAGES.installing }];
    } else if (this.failure !== undefined) {
      this.tree = [{ kind: 'message', text: `Could not read what is deployed: ${this.failure}` }];
    } else {
      let own: Row[] = [];
      if (this.answer?.state === 'grail-too-old') {
        own = [{ kind: 'message', text: MESSAGES.grailTooOld }];
      } else if (this.answer?.state === 'rowan-too-old') {
        own = [{ kind: 'message', text: MESSAGES.rowanTooOld }];
      } else if (this.answer?.state === 'ok') {
        const nodes = buildTree(
          this.answer.modules,
          (m) => this.statusOf(m),
          (m) => projectRoot(m, (file) => fs.existsSync(file)),
        );
        own = nodes.length ? nodes : [{ kind: 'message', text: MESSAGES.empty }];
      }
      const library = this.answer?.state === 'ok' ? (this.answer.builtins ?? []) : [];
      this.tree = [...own, ...loadedGroups(this.projects ?? [], library, runtimeStates())];
    }
    this.emitter.fire(undefined);
  }
}

/**
 * Grail and the MCP server are staged as plain files, not git checkouts, so
 * Rowan was never told their commit: take it from the stamp GemDB wrote when
 * it installed each one.
 */
function withInstalledCommits(projects: LoadedProject[]): LoadedProject[] {
  const stamped: Record<string, () => string> = {
    Grail: () => grailLabel(installedGrailStamp()),
    Mcp: () => mcpLabel(installedMcpStamp()),
  };
  return projects.map((p) => {
    const fromStamp = stamped[p.name];
    if (p.commit || !fromStamp) return p;
    const label = fromStamp();
    return label === 'unknown' ? p : { ...p, commit: label };
  });
}

/**
 * Why a runtime project might be missing from Rowan's list, or that it is
 * being installed again: the MCP server is off by default, so its row says so
 * rather than leaving its absence to read as a fault.
 */
function runtimeStates(): Partial<Record<string, RuntimeState>> {
  return {
    ...(isInstalling('grail') ? { Grail: 'installing' as const } : {}),
    Mcp: isInstalling('mcp') ? 'installing' : mcpEnabled() ? 'notInstalled' : 'off',
  };
}

/** A file's text, or undefined when this machine cannot read it. */
function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * The MCP server's project comes and goes with the server: GemDB writes the
 * router's state file when it starts the server, and removes it when it stops.
 */
function mcpRouterWatcher(changed: () => void): vscode.Disposable {
  const file = mcpRouterStatePath();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(path.dirname(file), path.basename(file)),
  );
  return vscode.Disposable.from(
    watcher,
    watcher.onDidCreate(changed),
    watcher.onDidChange(changed),
    watcher.onDidDelete(changed),
  );
}

function moduleOf(row: Row | undefined): DeployedModule | undefined {
  return row?.kind === 'module' ? row.module : undefined;
}

/** Register the view, its commands and its read-only documents. */
export function registerPackages(context: vscode.ExtensionContext): PackagesProvider {
  const view = new PackagesProvider(context.extensionPath);
  const treeView = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: view });
  const deployed: vscode.TextDocumentContentProvider = {
    provideTextDocumentContent: (uri) => view.moduleFor(uri)?.source ?? '',
  };
  context.subscriptions.push(
    treeView,
    treeView.onDidChangeVisibility((event) => {
      if (event.visible) view.refresh();
    }),
    vscode.workspace.registerTextDocumentContentProvider(DEPLOYED_SCHEME, deployed),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme === 'file') view.fileSaved(doc.uri.fsPath);
    }),
    vscode.commands.registerCommand('gemdb.packages.refresh', () => view.refresh()),
    // Grail's install finished (or failed): what it says now is worth reading.
    onDidAttemptGrailInstall(() => view.refresh()),
    // An install of Grail or the MCP server started or settled: show it on its row.
    onDidChangeInstalls(() => view.refresh()),
    // The GemDB Shell and file runs import and commit in their own processes.
    vscode.window.onDidCloseTerminal((terminal) => {
      if (terminal.name.startsWith('GemDB')) view.refresh();
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) view.recheckFiles();
    }),
    mcpRouterWatcher(() => view.refresh()),
    vscode.commands.registerCommand('gemdb.packages.openFile', async (row: Row) => {
      const module = moduleOf(row);
      if (!module || !hasFile(module)) return;
      await vscode.window.showTextDocument(vscode.Uri.file(module.path as string));
    }),
    vscode.commands.registerCommand('gemdb.packages.showDeployed', async (row: Row) => {
      const module = moduleOf(row);
      if (!module) return;
      const doc = await vscode.workspace.openTextDocument(deployedUri(module));
      await vscode.languages.setTextDocumentLanguage(doc, 'python');
      await vscode.window.showTextDocument(doc, { preview: true });
    }),
    vscode.commands.registerCommand('gemdb.packages.compare', async (row: Row) => {
      const module = moduleOf(row);
      if (!module || !hasFile(module)) return;
      try {
        await vscode.commands.executeCommand(
          'vscode.diff',
          deployedUri(module),
          vscode.Uri.file(module.path as string),
          `${module.name}: deployed ↔ ${path.basename(module.path as string)}`,
        );
      } catch (e) {
        void vscode.window.showErrorMessage(`Could not compare ${module.name}: ${errorMessage(e)}`);
      }
    }),
  );
  return view;
}
