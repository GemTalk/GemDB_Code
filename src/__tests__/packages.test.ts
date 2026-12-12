import { describe, expect, it } from 'vitest';
import {
  DEPLOYED_QUERY,
  LoadedNode,
  PROJECTS_QUERY,
  loadedGroups,
  parseProjects,
  DeployedModule,
  ModuleStatus,
  PackageNode,
  buildTree,
  editsSummary,
  moreUrgent,
  nestByName,
  normalizeSource,
  parseDeployed,
  projectRoot,
  shortPath,
  statusOf,
  statusText,
  topFolder,
} from '../packages';

/**
 * The Packages view's model: statuses against the file, where a module's
 * project is, and how the tree is arranged. The rows are shaped as Grail's
 * gemdb.modules.deployed() answers them.
 */

function mod(
  name: string,
  file: string | null,
  more: Partial<DeployedModule> = {},
): DeployedModule {
  return {
    app: null,
    name,
    path: file,
    fingerprint: '1',
    source: 'x = 1\n',
    dirty: false,
    builtin: false,
    edits: [],
    ...more,
  };
}

/** A tree as indented text: label, then the status in brackets. */
function render(nodes: PackageNode[], depth = 0): string[] {
  return nodes.flatMap((node) => {
    const label =
      node.kind === 'app'
        ? `${node.label}${node.project ? ` · ${node.project}` : ''}`
        : node.kind === 'project'
          ? node.folder
          : node.kind === 'nofile'
            ? 'No file'
            : `${node.label}${node.module ? '' : ' (package)'}`;
    return [`${'  '.repeat(depth)}${label} [${node.status}]`, ...render(node.children, depth + 1)];
  });
}

describe('statusOf', () => {
  it('matches when the file is what was deployed', () => {
    expect(statusOf(mod('m', '/p/m.py'), 'x = 1\n')).toBe('matches');
  });

  it('matches a file with Windows line endings or a byte-order mark, as Grail reads it', () => {
    expect(statusOf(mod('m', '/p/m.py'), '\uFEFFx = 1\r\n')).toBe('matches');
  });

  it('is changed when the file differs', () => {
    expect(statusOf(mod('m', '/p/m.py'), 'x = 2\n')).toBe('changed');
  });

  it('is unreadable when the file cannot be read here', () => {
    expect(statusOf(mod('m', '/srv/m.py'), undefined)).toBe('unreadable');
  });

  it('is nofile for a module built from no file', () => {
    expect(statusOf(mod('m', null), undefined)).toBe('nofile');
    expect(statusOf(mod('m', ''), undefined)).toBe('nofile');
  });

  it('is edited when the database changed it, whatever the file says', () => {
    const edits = [{ kind: 'changed' as const, name: 'RATE', old: 'RATE = 3', new: null }];
    expect(statusOf(mod('m', '/p/m.py', { edits }), 'x = 1\n')).toBe('edited');
    expect(statusOf(mod('m', '/p/m.py', { dirty: true }), 'x = 2\n')).toBe('edited');
  });

  it('ranks edited above changed above unreadable above no file above matches', () => {
    const order: ModuleStatus[] = ['matches', 'nofile', 'unreadable', 'changed', 'edited'];
    expect(order.reduce(moreUrgent)).toBe('edited');
    expect(moreUrgent('matches', 'changed')).toBe('changed');
    expect(moreUrgent('nofile', 'unreadable')).toBe('unreadable');
  });
});

describe('statusText', () => {
  it('calls an unreadable file not on this machine only for an external database', () => {
    expect(statusText('unreadable', true)).toBe('file not on this machine');
    expect(statusText('unreadable', false)).toBe('file not found');
    expect(statusText('changed', true)).toBe('file changed since deploy');
  });
});

describe('normalizeSource', () => {
  it('makes CR and CRLF line feeds and drops a leading byte-order mark', () => {
    expect(normalizeSource('\uFEFFa\r\nb\rc\n')).toBe('a\nb\nc\n');
  });
});

describe('where a module belongs', () => {
  it('finds the folder holding its top-level package or module', () => {
    expect(topFolder(mod('shop.models', '/code/shop/shop/models.py'))).toBe('/code/shop');
    expect(topFolder(mod('shop', '/code/shop/shop/__init__.py'))).toBe('/code/shop');
    expect(topFolder(mod('script', '/code/tools/script.py'))).toBe('/code/tools');
    expect(topFolder(mod('a.b.c', '/x/a/b/c.py'))).toBe('/x');
  });

  it('takes the nearest pyproject.toml above the file, which may be above that folder', () => {
    const projects = new Set(['/code/shop/pyproject.toml']);
    const exists = (file: string): boolean => projects.has(file);
    // A src layout: the package is under src/, the project file beside it.
    expect(projectRoot(mod('shop.models', '/code/shop/src/shop/models.py'), exists)).toBe(
      '/code/shop',
    );
  });

  it('falls back to the folder holding the package when there is no pyproject.toml', () => {
    expect(projectRoot(mod('shop.models', '/code/shop/shop/models.py'), () => false)).toBe(
      '/code/shop',
    );
  });

  it('has no project for a module with no file', () => {
    expect(projectRoot(mod('m', null), () => true)).toBeUndefined();
  });

  it('writes a folder under the home directory with a tilde', () => {
    expect(shortPath('/Users/me/code/shop', '/Users/me')).toBe('~/code/shop');
    expect(shortPath('/srv/shop', '/Users/me')).toBe('/srv/shop');
    expect(shortPath('/Users/meg/x', '/Users/me')).toBe('/Users/meg/x');
  });
});

describe('the tree', () => {
  const status = (m: DeployedModule): ModuleStatus => statusOf(m, m.source);
  const folder = (m: DeployedModule): string | undefined => topFolder(m);

  it('nests modules by dotted name, a package that was never deployed included', () => {
    const tree = nestByName(
      [mod('shop.models', '/c/shop/models.py'), mod('shop.views.cart', '/c/shop/views/cart.py')],
      status,
    );
    expect(render(tree)).toEqual([
      'shop (package) [matches]',
      '  models [matches]',
      '  views (package) [matches]',
      '    cart [matches]',
    ]);
  });

  it('puts the default namespace first as Default, and names a one-project app by its folder', () => {
    const tree = buildTree(
      [
        mod('shop', '/c/shop/shop/__init__.py', { app: 'shop' }),
        mod('notes', '/c/nb/notes.py'),
        mod('blog', '/c/blog/blog.py', { app: 'blog' }),
      ],
      status,
      folder,
    );
    expect(render(tree)).toEqual([
      'Default · /c/nb [matches]',
      '  notes [matches]',
      'blog · /c/blog [matches]',
      '  blog [matches]',
      'shop · /c/shop [matches]',
      '  shop [matches]',
    ]);
  });

  it('lists an app with several projects by project, and modules with no file apart', () => {
    const tree = buildTree(
      [
        mod('shop', '/c/shop/shop.py', { app: 'shop' }),
        mod('billing', '/c/billing/billing.py', { app: 'shop' }),
        mod('scratch', null, { app: 'shop' }),
      ],
      status,
      folder,
    );
    expect(render(tree)).toEqual([
      'shop [nofile]',
      '  /c/billing [matches]',
      '    billing [matches]',
      '  /c/shop [matches]',
      '    shop [matches]',
      '  No file [nofile]',
      '    scratch [nofile]',
    ]);
  });

  it('shows on each package and app the most urgent status beneath it', () => {
    const tree = buildTree(
      [
        mod('shop.models', '/c/shop/models.py'),
        mod('shop.views', '/c/shop/views.py', {
          edits: [{ kind: 'changed', name: 'f', old: 'a', new: null }],
        }),
        mod('shop.util', '/c/shop/util.py', { source: 'changed on disk' }),
      ],
      (m) => statusOf(m, m.name === 'shop.util' ? 'x = 1\n' : m.source),
      folder,
    );
    expect(render(tree)).toEqual([
      'Default · /c [edited]',
      '  shop (package) [edited]',
      '    models [matches]',
      '    util [changed]',
      '    views [edited]',
    ]);
  });

  it('leaves out the modules that ship with Grail', () => {
    const tree = buildTree(
      [
        mod('json', '/grail/src/python/stdlib/json/__init__.py', { builtin: true }),
        mod('notes', '/c/notes.py'),
      ],
      status,
      folder,
    );
    expect(render(tree)).toEqual(['Default · /c [matches]', '  notes [matches]']);
  });

  it('is empty when nothing of the user is deployed', () => {
    expect(buildTree([mod('json', '/g/json.py', { builtin: true })], status, folder)).toEqual([]);
  });
});

describe('reading what is deployed', () => {
  it('reads the rows the query printed', () => {
    const answer = parseDeployed(
      'noise\n{"state": "ok", "modules": [{"app": null, "name": "m", "path": "/p/m.py", "fingerprint": "1", "source": "x = 1\\n", "dirty": false, "builtin": false}]}\n',
    );
    expect(answer.state).toBe('ok');
    if (answer.state === 'ok') {
      expect(answer.modules[0]?.name).toBe('m');
      // A Grail from before edits were reported answers no edits key: it reads as none.
      expect(answer.modules[0]?.edits).toEqual([]);
    }
  });

  it('says when Grail or Rowan is too old', () => {
    expect(parseDeployed('{"state": "grail-too-old"}\n').state).toBe('grail-too-old');
    expect(parseDeployed('{"state": "rowan-too-old"}\n').state).toBe('rowan-too-old');
  });

  it('refuses an answer with no JSON line', () => {
    expect(() => parseDeployed('Traceback (most recent call last):\n')).toThrow(
      /Unexpected answer/,
    );
  });

  it('asks Grail for user modules only, and copes with an old Grail or Rowan', () => {
    expect(DEPLOYED_QUERY).toContain('gemdb.modules');
    expect(DEPLOYED_QUERY).toContain('not _d["builtin"]');
    expect(DEPLOYED_QUERY).toContain('NotImplementedError');
    expect(DEPLOYED_QUERY).toContain('AttributeError');
  });

  it('summarises edits in one line', () => {
    expect(
      editsSummary([
        { kind: 'changed', name: 'RATE', old: 'RATE = 3', new: null },
        { kind: 'added', name: 'extra', old: null, new: 'def extra(): ...' },
      ]),
    ).toBe('RATE changed, extra added');
  });
});

describe('the Rowan projects below the apps', () => {
  // As a 4.0.0.a9 stone with Grail and the MCP server answered PROJECTS_QUERY.
  const answer = [
    'Announcements\tdf066fc\tfalse\t/gs/projects/Announcements\t3\tAnnouncements-Core,Announcements-Tests,Announcements-Utilities',
    'Grail\tccde366\tfalse\t/root/grail\t2\tGrail-Kernel,Grail-Python',
    'Mcp\t7ab1067\tfalse\t/root/mcp\t1\tMcp-Core',
    'Rowan\t9bef1eb33\tfalse\t/gs/rowan3\t1\tRowan-Kernel',
    'UnPackaged\t\ttrue\t\t0\t',
    '',
  ].join('\n');
  const library = [
    { name: 'json', path: '/g/stdlib/json/__init__.py' },
    { name: 'json.decoder', path: '/g/stdlib/json/decoder.py' },
    { name: 'email.parser', path: '/g/stdlib/email/parser.py' },
  ];

  function render(nodes: LoadedNode[], depth = 0): string[] {
    return nodes.flatMap((n) => [
      `${'  '.repeat(depth)}${
        n.kind === 'group'
          ? n.label
          : n.kind === 'loaded'
            ? `${n.label} ${n.project.commit}${n.project.dirty ? ' *' : ''}${n.installing ? ' (installing)' : ''}`
            : n.kind === 'notLoaded'
              ? `${n.label} (${n.state})`
              : n.kind === 'stdlib'
                ? `Python standard library (${n.modules})`
                : n.kind === 'rowanPackage'
                  ? `[${n.name}]`
                  : `${n.label}${n.path ? '' : ' (package)'}`
      }`,
      ...render(n.children, depth + 1),
    ]);
  }

  it('reads one project a line, with its packages, one with no repository included', () => {
    const projects = parseProjects(answer);
    expect(projects.map((p) => p.name)).toEqual([
      'Announcements',
      'Grail',
      'Mcp',
      'Rowan',
      'UnPackaged',
    ]);
    expect(projects[1]?.packageNames).toEqual(['Grail-Kernel', 'Grail-Python']);
    expect(projects[4]).toEqual({
      name: 'UnPackaged',
      commit: '',
      dirty: true,
      root: '',
      packages: 0,
      packageNames: [],
    });
  });

  it('puts what GemDB installs under Runtime and what came with the engine under System', () => {
    expect(render(loadedGroups(parseProjects(answer), library))).toEqual([
      'Runtime',
      '  Grail ccde366',
      '    Python standard library (3)',
      '      email (package)',
      '        parser',
      '      json',
      '        decoder',
      '    [Grail-Kernel]',
      '    [Grail-Python]',
      '  MCP server 7ab1067',
      '    [Mcp-Core]',
      'System',
      '  Announcements df066fc',
      '    [Announcements-Core]',
      '    [Announcements-Tests]',
      '    [Announcements-Utilities]',
      '  Rowan 9bef1eb33',
      '    [Rowan-Kernel]',
      '  UnPackaged  *',
    ]);
  });

  it("leaves out a group with nothing in it, and Grail's library when none is deployed", () => {
    const onlyEngine = parseProjects('Rowan\t9bef1eb33\tfalse\t/gs/rowan3\t1\tRowan-Kernel\n');
    expect(render(loadedGroups(onlyEngine, []))).toEqual([
      'System',
      '  Rowan 9bef1eb33',
      '    [Rowan-Kernel]',
    ]);
    expect(render(loadedGroups(parseProjects('Grail\tccde366\tfalse\t/r\t0\t\n'), []))).toEqual([
      'Runtime',
      '  Grail ccde366',
    ]);
    expect(loadedGroups([], [])).toEqual([]);
  });

  it('keeps a row for a runtime project that is not loaded, saying why', () => {
    const grailOnly = parseProjects('Grail\tccde366\tfalse\t/r\t0\t\n');
    expect(render(loadedGroups(grailOnly, [], { Mcp: 'off' }))).toEqual([
      'Runtime',
      '  Grail ccde366',
      '  MCP server (off)',
    ]);
    expect(render(loadedGroups(grailOnly, [], { Mcp: 'installing' }))).toEqual([
      'Runtime',
      '  Grail ccde366',
      '  MCP server (installing)',
    ]);
    expect(render(loadedGroups(grailOnly, [], { Mcp: 'notInstalled' }))).toEqual([
      'Runtime',
      '  Grail ccde366',
      '  MCP server (notInstalled)',
    ]);
  });

  it('marks a loaded runtime project that is being installed again', () => {
    expect(
      render(loadedGroups(parseProjects(answer), [], { Mcp: 'installing' })).slice(0, 5),
    ).toEqual([
      'Runtime',
      '  Grail ccde366',
      '    [Grail-Kernel]',
      '    [Grail-Python]',
      '  MCP server 7ab1067 (installing)',
    ]);
  });

  it('asks Rowan for every project and its packages, guarding each field', () => {
    expect(PROJECTS_QUERY).toContain('projectNames');
    expect(PROJECTS_QUERY).toContain('loadedCommitId');
    expect(PROJECTS_QUERY).toContain('packageNames');
    expect(PROJECTS_QUERY).toContain('on: Error do:');
  });

  it("sends Grail's modules as names and paths only", () => {
    expect(DEPLOYED_QUERY).toContain('"builtins"');
    expect(DEPLOYED_QUERY).not.toMatch(/"builtins": \[_d /);
  });
});
