import * as path from 'path';

/**
 * The Packages view's model: what is deployed in the database, arranged the way
 * a developer thinks of their code, and how each module stands against its file.
 * No `vscode` here, so all of it is unit-tested as plain functions; the view
 * (`packagesView.ts`) reads the database and the disk and hands the results in.
 *
 * What is deployed comes from Grail, `gemdb.modules.deployed()`, which reads
 * Rowan's record of every build of a module from a file. GemDB never reads
 * Grail's internals (docs/packages.md, decision 1).
 */

/** An edit made in the database since the module was built, as Grail reports it. */
export interface DeployedEdit {
  kind: 'added' | 'changed' | 'removed';
  /** Its path in the module: `price`, `Policy.renew`, `RATE`, `statement 3`. */
  name: string;
  old: string | null;
  /** What it became; null when it was removed, or when Grail could not say. */
  new: string | null;
}

/** One row of `gemdb.modules.deployed()`. */
export interface DeployedModule {
  /** The namespace, null for the default one. */
  app: string | null;
  name: string;
  /** The file it was built from; null or empty for a module with no file. */
  path: string | null;
  fingerprint: string;
  /** The source it was built from, with line endings made line feeds. */
  source: string;
  dirty: boolean;
  /** Ships with Grail (the standard library, gemdb, the vendored frameworks). */
  builtin: boolean;
  edits: DeployedEdit[];
}

/**
 * How a module stands, most urgent first: that order is what a package row
 * shows for its children (`URGENCY`).
 *
 * - `edited`: changed in the database since it was built (a notebook rebound
 *   one of its functions, say), so the database no longer matches any file.
 * - `changed`: the file has changed since the module was built, so the next
 *   import would rebuild it.
 * - `unreadable`: built from a file this machine cannot read — an external
 *   database's server path, or a file since deleted (decision 9).
 * - `nofile`: built from no file at all.
 * - `matches`: the file is what was deployed.
 */
export type ModuleStatus = 'edited' | 'changed' | 'unreadable' | 'nofile' | 'matches';

export const URGENCY: readonly ModuleStatus[] = [
  'edited',
  'changed',
  'unreadable',
  'nofile',
  'matches',
];

export const STATUS_TEXT: Record<ModuleStatus, string> = {
  edited: 'edited in the database',
  changed: 'file changed since deploy',
  unreadable: 'file not found',
  nofile: 'no file',
  matches: 'matches file',
};

/**
 * What to call a status. A file this machine cannot read is "not on this
 * machine" for an external database, whose files are on its server (decision
 * 9), and "not found" for GemDB's own, where it was deleted or moved.
 */
export function statusText(status: ModuleStatus, external: boolean): string {
  return status === 'unreadable' && external ? 'file not on this machine' : STATUS_TEXT[status];
}

/** The more urgent of two statuses. */
export function moreUrgent(a: ModuleStatus, b: ModuleStatus): ModuleStatus {
  return URGENCY.indexOf(a) <= URGENCY.indexOf(b) ? a : b;
}

/**
 * Text as Grail's parser reads it, so a file compares equal to the source it
 * was built from: line endings made line feeds and a UTF-8 byte-order mark
 * dropped (Grail's loader drops it when it decodes the file).
 */
export function normalizeSource(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/** Does this module have a file to compare with? */
export function hasFile(module: DeployedModule): boolean {
  return typeof module.path === 'string' && module.path.length > 0;
}

/**
 * Where `module` stands, given its file's text as read now: undefined when the
 * file could not be read. An edit in the database outranks the file, since the
 * database then matches no file at all.
 */
export function statusOf(module: DeployedModule, fileText: string | undefined): ModuleStatus {
  if (module.dirty || module.edits.length > 0) return 'edited';
  if (!hasFile(module)) return 'nofile';
  if (fileText === undefined) return 'unreadable';
  return normalizeSource(fileText) === module.source ? 'matches' : 'changed';
}

/**
 * The folder that holds the top of `module`'s package: `/code/shop` for
 * `shop.models` at `/code/shop/shop/models.py`, and for `shop` at
 * `/code/shop/shop/__init__.py`. Undefined when the path is too short for the
 * name, which a real build never answers.
 */
export function topFolder(module: DeployedModule): string | undefined {
  if (!hasFile(module)) return undefined;
  const file = module.path as string;
  const isInit = path.basename(file) === '__init__.py';
  let dir = path.dirname(file);
  const levels = module.name.split('.').length - 1 + (isInit ? 1 : 0);
  for (let i = 0; i < levels; i++) {
    const up = path.dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
  return dir;
}

/**
 * The project a module belongs to (decision 4a): the folder of the nearest
 * `pyproject.toml` above its file, else the folder holding its top-level
 * package or module. Not the git root: dotfiles kept in a home directory would
 * lump everything together, and the server may not see the repository. A file
 * this machine cannot read cannot be searched above, so it takes the folder.
 */
export function projectRoot(
  module: DeployedModule,
  exists: (file: string) => boolean,
): string | undefined {
  const top = topFolder(module);
  if (!hasFile(module) || top === undefined) return top;
  let dir = path.dirname(module.path as string);
  for (;;) {
    if (exists(path.join(dir, 'pyproject.toml'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return top;
    dir = up;
  }
}

/** `~/code/shop` for a folder under the home directory, the folder otherwise. */
export function shortPath(folder: string, home: string): string {
  if (home && (folder === home || folder.startsWith(home + path.sep))) {
    return '~' + folder.slice(home.length);
  }
  return folder;
}

/** A row of the tree. */
export type PackageNode =
  | {
      kind: 'app';
      /** The app's name, or "Default" for the default namespace. */
      label: string;
      app: string | null;
      /** Its one project's folder, when it has exactly one (decision 3). */
      project?: string;
      status: ModuleStatus;
      children: PackageNode[];
    }
  | { kind: 'project'; folder: string; status: ModuleStatus; children: PackageNode[] }
  | {
      kind: 'module';
      /** The last part of its dotted name. */
      label: string;
      /** Its full dotted name. */
      name: string;
      /** The deployed module of that name, absent for a package nothing deployed as a module. */
      module?: DeployedModule;
      status: ModuleStatus;
      children: PackageNode[];
    }
  | { kind: 'nofile'; status: ModuleStatus; children: PackageNode[] };

export const DEFAULT_APP_LABEL = 'Default';

/**
 * Nest modules by dotted name: `shop.models` under `shop`, whether or not `shop`
 * itself was deployed. Each row carries the most urgent status beneath it.
 */
export function nestByName(
  modules: DeployedModule[],
  statusFor: (module: DeployedModule) => ModuleStatus,
): PackageNode[] {
  type Branch = { name: string; module?: DeployedModule; kids: Map<string, Branch> };
  const top: Map<string, Branch> = new Map();
  for (const module of modules) {
    let level = top;
    const parts = module.name.split('.');
    parts.forEach((part, i) => {
      const name = parts.slice(0, i + 1).join('.');
      let branch = level.get(part);
      if (!branch) {
        branch = { name, kids: new Map() };
        level.set(part, branch);
      }
      if (i === parts.length - 1) branch.module = module;
      level = branch.kids;
    });
  }
  const toNodes = (level: Map<string, Branch>): PackageNode[] =>
    [...level.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, branch]) => {
        const children = toNodes(branch.kids);
        const own: ModuleStatus[] = branch.module ? [statusFor(branch.module)] : [];
        const status = [...own, ...children.map((c) => c.status)].reduce(moreUrgent, 'matches');
        return {
          kind: 'module' as const,
          label,
          name: branch.name,
          ...(branch.module ? { module: branch.module } : {}),
          status,
          children,
        };
      });
  return toNodes(top);
}

function worst(nodes: PackageNode[]): ModuleStatus {
  return nodes.map((n) => n.status).reduce(moreUrgent, 'matches');
}

/**
 * The whole tree (decisions 3 and 4b): apps, the default namespace first as
 * "Default"; under each, its projects by folder, unless it has just one, which
 * the app row names instead; under those, modules nested by dotted name; and a
 * "No file" group for modules built from no file. Modules that ship with Grail
 * are left out: they are the runtime, not the user's code.
 */
export function buildTree(
  modules: DeployedModule[],
  statusFor: (module: DeployedModule) => ModuleStatus,
  rootFor: (module: DeployedModule) => string | undefined,
): PackageNode[] {
  const byApp = new Map<string | null, DeployedModule[]>();
  for (const module of modules) {
    if (module.builtin) continue;
    const list = byApp.get(module.app) ?? [];
    list.push(module);
    byApp.set(module.app, list);
  }
  const apps = [...byApp.keys()].sort((a, b) =>
    a === null ? -1 : b === null ? 1 : a.localeCompare(b),
  );
  return apps.map((app): PackageNode => {
    const own = byApp.get(app) ?? [];
    const byProject = new Map<string, DeployedModule[]>();
    const noFile: DeployedModule[] = [];
    for (const module of own) {
      const root = rootFor(module);
      if (root === undefined) {
        noFile.push(module);
        continue;
      }
      const list = byProject.get(root) ?? [];
      list.push(module);
      byProject.set(root, list);
    }
    const projects = [...byProject.keys()].sort();
    const noFileNodes: PackageNode[] = noFile.length
      ? [
          {
            kind: 'nofile',
            children: nestByName(noFile, statusFor),
            status: 'matches',
          },
        ]
      : [];
    for (const node of noFileNodes) node.status = worst(node.children);
    const label = app ?? DEFAULT_APP_LABEL;
    if (projects.length === 1) {
      const folder = projects[0] as string;
      const children = [...nestByName(byProject.get(folder) ?? [], statusFor), ...noFileNodes];
      return { kind: 'app', label, app, project: folder, status: worst(children), children };
    }
    const children: PackageNode[] = [
      ...projects.map((folder): PackageNode => {
        const nested = nestByName(byProject.get(folder) ?? [], statusFor);
        return { kind: 'project', folder, status: worst(nested), children: nested };
      }),
      ...noFileNodes,
    ];
    return { kind: 'app', label, app, status: worst(children), children };
  });
}

/** One line naming a module's edits, for its tooltip: "RATE changed, extra added". */
export function editsSummary(edits: DeployedEdit[]): string {
  return edits.map((edit) => `${edit.name} ${edit.kind}`).join(', ');
}

/**
 * The Python that reads what is deployed, printing one line of JSON. Grail's
 * own modules cross the wire as names and paths only: their source is most of
 * the bytes, and the view lists them under Grail without comparing them.
 */
export const DEPLOYED_QUERY = `import json as _json
try:
    import gemdb.modules as _gm
    _deployed = _gm.deployed
except (ImportError, AttributeError):
    print(_json.dumps({"state": "grail-too-old"}))
else:
    try:
        _rows = _deployed()
        print(_json.dumps({"state": "ok", "builtins": [{"name": _d["name"], "path": _d["path"]} for _d in _rows if _d["builtin"] and _d["app"] is None], "modules": [_d for _d in _rows if not _d["builtin"]]}))
    except NotImplementedError:
        print(_json.dumps({"state": "rowan-too-old"}))
`;

/** What the deployed query answered. */
export type DeployedAnswer =
  | { state: 'ok'; modules: DeployedModule[]; builtins?: LibraryModule[] }
  | { state: 'grail-too-old' }
  | { state: 'rowan-too-old' };

/** Parse the deployed query's printed line; throws on anything else. */
export function parseDeployed(output: string): DeployedAnswer {
  const line = output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
    .pop();
  if (!line) throw new Error(`Unexpected answer from the database: ${output.slice(0, 200)}`);
  const answer = JSON.parse(line) as DeployedAnswer;
  if (answer.state === 'ok') {
    answer.modules = answer.modules.map((m) => ({ ...m, edits: m.edits ?? [] }));
  }
  return answer;
}

/** What the view says when it has no rows to show, or one line instead of them. */
export const MESSAGES = {
  stopped: 'Start GemDB to see what is deployed.',
  installing: 'Installing Python support…',
  reading: 'Reading what is deployed…',
  empty:
    'Nothing deployed yet. Import a module of your own from a notebook or the GemDB Shell, then commit, and it appears here.',
  grailTooOld: "This database's Grail is too old for Packages.",
  rowanTooOld:
    "This database's Rowan is too old for Packages: it does not record deployed modules.",
} as const;

/** A Rowan project loaded in the database: Grail, the MCP server, the engine's own. */
export interface LoadedProject {
  name: string;
  /** The commit it was loaded from; empty when Rowan was not told one. */
  commit: string;
  /** Changed in the database since it was loaded. */
  dirty: boolean;
  /** Where it was loaded from; empty when Rowan cannot say. */
  root: string;
  packages: number;
  /** Its Rowan packages, by name. */
  packageNames: string[];
}

/** A module that ships with Grail: what the view needs to list it and open its file. */
export interface LibraryModule {
  name: string;
  path: string | null;
}

/**
 * The projects GemDB installs for Python to run on, in the order shown, with
 * what to call them: the rest of what Rowan has loaded came with the engine.
 */
export const RUNTIME_PROJECTS: readonly { project: string; label: string }[] = [
  { project: 'Grail', label: 'Grail' },
  { project: 'Mcp', label: 'MCP server' },
];

/**
 * Smalltalk answering one line per loaded Rowan project: name, loaded commit,
 * dirty, where it was loaded from, how many packages, and their names
 * (comma-separated), tab-separated. Each
 * field is guarded: a project Rowan has no repository for (UnPackaged) cannot
 * say where it came from, and that must not lose the others.
 */
export const PROJECTS_QUERY = `| rowan out field |
rowan := System myUserProfile symbolList objectNamed: #'Rowan'.
rowan isNil ifTrue: [^ ''].
out := WriteStream on: String new.
field := [:block | | v | v := [block value] on: Error do: [:e | e return: '']. v isNil ifTrue: [''] ifFalse: [v asString]].
rowan projectNames asSortedCollection do: [:name | | p |
  p := rowan projectNamed: name.
  out nextPutAll: name asString; tab;
    nextPutAll: (field value: [p loadedCommitId]); tab;
    nextPutAll: (field value: [p isDirty printString]); tab;
    nextPutAll: (field value: [p repositoryRootPath]); tab;
    nextPutAll: (field value: [p packageNames size printString]); tab;
    nextPutAll: (field value: [| s | s := WriteStream on: String new. p packageNames asSortedCollection do: [:each | s nextPutAll: each] separatedBy: [s nextPut: $,]. s contents]); lf].
^ out contents`;

/** Parse what PROJECTS_QUERY answered. */
export function parseProjects(text: string): LoadedProject[] {
  return text
    .split('\n')
    .filter((line) => line.includes('\t'))
    .map((line) => {
      const [name = '', commit = '', dirty = '', root = '', packages = '', names = ''] =
        line.split('\t');
      return {
        name,
        commit,
        dirty: dirty === 'true',
        root,
        packages: Number(packages) || 0,
        packageNames: names ? names.split(',') : [],
      };
    });
}

/**
 * Where a runtime project stands apart from what Rowan reports: switched off in
 * settings, being installed, or due but not in the database (an install that
 * failed, or one waiting for the next start).
 */
export type RuntimeState = 'off' | 'installing' | 'notInstalled';

/** A row below the user's apps: a group, a project in it, or Grail's standard library. */
export type LoadedNode =
  | { kind: 'group'; label: 'Runtime' | 'System'; children: LoadedNode[] }
  | {
      kind: 'loaded';
      label: string;
      project: LoadedProject;
      /** Being installed again (an update): it stays listed meanwhile. */
      installing?: boolean;
      children: LoadedNode[];
    }
  | { kind: 'notLoaded'; label: string; state: RuntimeState; children: LoadedNode[] }
  | { kind: 'stdlib'; modules: number; children: LoadedNode[] }
  | { kind: 'rowanPackage'; name: string; children: LoadedNode[] }
  | {
      kind: 'library';
      /** The last part of its dotted name. */
      label: string;
      name: string;
      /** Its file, absent for a package whose own module is not deployed. */
      path?: string;
      children: LoadedNode[];
    };

/** Grail's modules nested by dotted name, as the user's are (`nestByName`). */
export function nestLibrary(modules: LibraryModule[]): LoadedNode[] {
  type Branch = { name: string; path?: string; kids: Map<string, Branch> };
  const top = new Map<string, Branch>();
  for (const module of modules) {
    let level = top;
    const parts = module.name.split('.');
    parts.forEach((part, i) => {
      let branch = level.get(part);
      if (!branch) {
        branch = { name: parts.slice(0, i + 1).join('.'), kids: new Map() };
        level.set(part, branch);
      }
      if (i === parts.length - 1 && module.path) branch.path = module.path;
      level = branch.kids;
    });
  }
  const toNodes = (level: Map<string, Branch>): LoadedNode[] =>
    [...level.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, branch]) => ({
        kind: 'library' as const,
        label,
        name: branch.name,
        ...(branch.path ? { path: branch.path } : {}),
        children: toNodes(branch.kids),
      }));
  return toNodes(top);
}

/**
 * Runtime (what GemDB installs: Grail, with its Python standard library as one
 * row, and the MCP server), then System (everything else Rowan has loaded,
 * which came with the engine), by name. A group with nothing in it is left out.
 */
export function loadedGroups(
  projects: LoadedProject[],
  library: LibraryModule[],
  runtimeStates: Partial<Record<string, RuntimeState>> = {},
): LoadedNode[] {
  const packagesOf = (p: LoadedProject): LoadedNode[] =>
    p.packageNames.map((name) => ({ kind: 'rowanPackage' as const, name, children: [] }));
  const runtime: LoadedNode[] = [];
  for (const { project: name, label } of RUNTIME_PROJECTS) {
    const project = projects.find((p) => p.name === name);
    const state = runtimeStates[name];
    if (!project) {
      // Listed anyway when GemDB knows why it is missing, so it never appears from nowhere.
      if (state) runtime.push({ kind: 'notLoaded', label, state, children: [] });
      continue;
    }
    const children: LoadedNode[] = [
      ...(name === 'Grail' && library.length > 0
        ? [{ kind: 'stdlib' as const, modules: library.length, children: nestLibrary(library) }]
        : []),
      ...packagesOf(project),
    ];
    runtime.push({
      kind: 'loaded',
      label,
      project,
      ...(state === 'installing' ? { installing: true } : {}),
      children,
    });
  }
  const runtimeNames = new Set(RUNTIME_PROJECTS.map((r) => r.project));
  const system: LoadedNode[] = projects
    .filter((p) => !runtimeNames.has(p.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((project): LoadedNode => ({
      kind: 'loaded',
      label: project.name,
      project,
      children: packagesOf(project),
    }));
  return [
    ...(runtime.length
      ? [{ kind: 'group' as const, label: 'Runtime' as const, children: runtime }]
      : []),
    ...(system.length
      ? [{ kind: 'group' as const, label: 'System' as const, children: system }]
      : []),
  ];
}
