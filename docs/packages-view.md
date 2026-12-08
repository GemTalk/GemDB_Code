# The Packages view

What Python is deployed in the database, and how each module stands against its
file; then, collapsed, the Rowan projects loaded under it. Read-only: it opens
files, shows deployed source and compares the two, and changes nothing.

Code: `src/packages.ts` (the model: statuses, projects, the tree, the queries,
no `vscode`), `src/packagesView.ts` (the tree view, its commands, the
`gemdb-deployed:` documents). Tests: `src/__tests__/packages.test.ts`,
`src/__integration__/packages.test.ts`.

## What it reads

- **Grail's `gemdb.modules.deployed()`**: every module built from a file, as
  Rowan recorded the build: its path, the source it was built from, whether it
  is dirty, and its `edits` (globals rebound in the database since). GemDB
  never reads Grail's internals for this. Grail's own modules (`builtin`)
  cross the wire as names and paths only, for the standard-library row; their
  source is most of the bytes.
- **Rowan's loaded projects** (`PROJECTS_QUERY`): name, loaded commit, dirty,
  where loaded from, packages. Each field is guarded, since `UnPackaged` has no
  repository to answer some of them.

Both run as `gemdb` in the extension's own session, through `extensionQuery`,
the queue Persisted Objects uses: a session refuses a second evaluation while
one runs, so every query on that session must go through the queue.

**Every read aborts first.** A session sees the database as of its last
transaction. Without the abort the view kept showing what it saw on its first
read, so the MCP server's project, committed later, never appeared however
often it was refreshed. The integration test deploys from another session and
reads again to hold this.

Grail and the MCP server are staged as plain files, so Rowan knows no commit for
them; the view takes it from the stamps GemDB writes when it installs each.

## When it reads

At the moments what is deployed can change, never on a timer: when the view is
shown; when the database starts or stops; when Grail's install finishes (and
not before: on a first start the read would fail and hold a session the install
is using, so while `grailNeedsUpdate` it says "Installing Python support…");
after a notebook cell; when a GemDB terminal closes (the Shell, a file run);
when the MCP server starts or stops (its router state file comes and goes).
VS Code asks a hidden view for nothing, so these cost nothing while it is
closed.

A read again keeps what is on screen and runs the view's progress bar until it
is back, then replaces the rows in place: emptying the view to say "Reading…"
on every cell, install and terminal close made it flicker. "Reading…" (with a
spinner) shows only before the first read has anything to show.

Installs show as they happen, not only once they have changed something.
`installGrail` and `installMcp` run inside `whileInstalling` (`installs.ts`),
whose `onDidChangeInstalls` the view listens to: while Grail's first install
runs the view says "Installing Python support…" with a spinner and its bar, and
an install of the MCP server, or of Grail over an older one, puts a spinner and
"installing…" on that project's own row.

Drift is judged on the extension's side: the file is read and compared with the
deployed source, line endings made line feeds and a BOM dropped, as Grail's
parser reads it. So saving a file, or the window regaining focus, re-colours
the view without a database read. A file this machine cannot read is "file not
found", or "file not on this machine" for an external database.

## How it is arranged

Your apps first ("Default" for the default namespace), then projects (the
nearest `pyproject.toml` above the file, else the folder holding the top-level
package; not the git root), then modules nested by dotted name, with "No file"
for modules built from no file. An app with one project names it on its own row.
A package or app shows the most urgent status beneath it: edited, changed, file
not found, no file, matches.

Below, collapsed, as other IDEs put libraries under a project's code:
**Runtime**, what GemDB installs for Python to run on (Grail, with its standard
library as one expandable row, and the MCP server, project `Mcp`, which is off
by default); then **System**, everything else Rowan has loaded, which came with
the engine. Each opens to its Rowan packages. A project Rowan reports dirty gets
a `*`, not words. The MCP server always has a row under Runtime: greyed with
"off in settings" while `gemdb.mcp.enabled` is off, "installing…" while it
installs, "not installed" if it is on but missing, so its absence never reads as
a fault.

`UnPackaged` always shows `*` on 4.0 engines: it holds kernel classes the engine
build generates (the stream classes, `GciLibrary`), and Rowan marks a package
dirty when a class is added to it. The fix belongs in the engine build, which
could mark it clean as its baseline; until then the view shows what Rowan says.

## What it needs

- A Grail with `gemdb.modules.deployed()` and Rowan's source registry (Rowan
  masterV4 `e567b0139`, GemStone 4.0.0.a9). Without it the view says "This
  database's Grail is too old for Packages" (or Rowan, when `deployed()` raises
  `NotImplementedError`) above Runtime and System, which need only Rowan.
- Per-definition `edits` need Rowan masterV4 `c11ed55ea` (4.0.0.a10); before
  that a module edited in the database is marked edited with no detail.
