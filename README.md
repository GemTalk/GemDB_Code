# GemDB Code

GemDB Code installs GemDB, an object database, and lets you work with it using Python in VS Code.
Unlike a SQL database, there are no tables to design and no SQL to write: your Python objects are
stored as they are, and every commit is an ACID (atomic, consistent, isolated, durable) transaction.
Create objects, commit transactions, and explore your data without leaving your editor. The guided
walkthrough takes you from install to your first commit.

GemDB Code is in beta and is not intended for production use.

GemDB Code runs one GemDB database under `~/GemDB`, with no server to install and no credentials to
manage. After the setup finishes, you can start testing out the GemDB Shell or a GemDB Notebook, or
move on and explore [the Brain Freeze demo](#the-brain-freeze-demo).

If you are evaluating GemDB, see the [frequently asked questions](#frequently-asked-questions): what
kind of database it is, how you find and work with your data, and what its limits are.

GemDB Code runs on macOS with Apple Silicon and on Linux (x86-64 or ARM64) and needs VS Code 1.101
or later. For a complete list, see [Requirements](#requirements).

## Start here

1. **Install GemDB Code.** In the Extensions view, search for `GemDB Code` and click **Install**.
   VS Code shows a dialog about the publisher, GemDB, which it marks as not verified. Choose
   **Trust Publisher & Install**. Setup then starts on its own.

2. **Let initial setup finish.** Progress appears in notifications at the bottom right of VS Code.
   If you miss one, click the bell icon in the status bar. If the operating system needs a setting
   changed, follow the prompts. For more information, see
   [Setup and permissions](#setup-and-permissions).

3. **Open the GemDB Code sidebar.** For more information, see
   [The GemDB Code sidebar](#the-gemdb-code-sidebar).

4. **Follow the walkthrough.** VS Code opens **Get Started with GemDB Code** the first time you
   install GemDB Code. It takes you through setup, the GemDB Shell, a notebook, exploring a real
   application, and stopping the database. To open it again, see
   [The guided walkthrough](#the-guided-walkthrough).

5. **Try the Brain Freeze demo.** You are ready to explore a working application. When VS Code
   prompts you to trust the folder, choose to trust it, so Python can run there. For more
   information, see [Trust `~/GemDB`](#trust-gemdb). To get started, click
   [The Brain Freeze demo](#the-brain-freeze-demo).

## Features to check out

### Python REPL: the GemDB Shell

The GemDB Shell is a Python shell (a REPL, or read-eval-print loop) that runs inside the database.
For more information, see [Python in the database](#python-in-the-database).

### Jupyter notebooks

GemDB Code comes with a ready-made GemDB Notebook, with an example that shows GemDB in action. The
Python kernel is built into the extension, so you do not need the Jupyter extension or a local
Python install.

Click **New GemDB Notebook** (the notebook icon) at the top of the GemDB Code sidebar to open a
notebook with a starter cell, ready to run.

```python
# Python here runs inside your GemDB database.
# Everything reachable from gemdb.root is still there tomorrow.
import gemdb

gemdb.root["greeting"] = "Hello from GemDB!"
gemdb.commit()

gemdb.root["greeting"]
```

Running the cell shows `'Hello from GemDB!'`. For more information, see [Notebooks](#notebooks).

### MCP server for AI agents

GemDB Code includes an MCP (Model Context Protocol) server, so AI agents such as Claude Code or
Cursor can explore your data, run Python in your database, and commit changes. For more information,
see [Connect an AI agent](#connect-an-ai-agent).

### Give an AI agent context about GemDB

An AI agent does not know how GemDB stores data unless you tell it. Paste this into your agent's
chat before you ask it to build or change an application, and replace the last line with what you
want:

```text
Read https://raw.githubusercontent.com/GemTalk/GemDB_Code/main/README.md before you write any code,
starting with the sections "Python in the database", "The `gemdb` command" and "Build an application
on GemDB". Then follow these rules:

- Keep the application's data in Python objects under `gemdb.root`, and call
  `gemdb.commit()` when a change is complete. There is no ORM or serialization step.
- Run the program with `gemdb`, for example `gemdb main.py`, not with `python3`.
- Give the application its own namespace. At the top level of the entry file, right after
  `import gemdb`, call `gemdb.use_namespace("<short app name>")`, and only then import the
  application's modules. Do not call it inside a function.
- Run the application from one entry file, such as `main.py`. A namespace accepts only one, so a
  second script, such as a test or admin file, fails. If the program has several tasks, choose the
  task with a command-line argument, in the form `gemdb main.py <task> [arguments]`.
- To look at the application's data through the MCP server or the GemDB Shell, call
  `gemdb.use_namespace("<short app name>")` first.

My application: <describe what you want it to do>
```

The link opens the README as plain Markdown, which agents read more efficiently than the page GitHub
renders.

---

## Reference

The rest of this page covers the details behind each feature.

- [Requirements](#requirements)
- [Platform support](#platform-support)
- [Setup and permissions](#setup-and-permissions)
- [The guided walkthrough](#the-guided-walkthrough)
- [The GemDB Code sidebar](#the-gemdb-code-sidebar)
- [Start and stop the database](#start-and-stop-the-database)
- [Sessions](#sessions)
- [Database space and garbage collection](#database-space-and-garbage-collection)
- [Python in the database](#python-in-the-database)
- [The `gemdb` command](#the-gemdb-command)
- [Build an application on GemDB](#build-an-application-on-gemdb)
- [Notebooks](#notebooks)
- [Debug a notebook cell](#debug-a-notebook-cell)
- [Connect an AI agent](#connect-an-ai-agent)
- [The Brain Freeze demo](#the-brain-freeze-demo)
- [Where things live](#where-things-live)
- [GemDB Code updates and associated data](#gemdb-code-updates-and-associated-data)
- [Settings](#settings)
- [Uninstall GemDB Code](#uninstall-gemdb-code)
- [Frequently asked questions](#frequently-asked-questions)
- [Privacy](#privacy)
- [License](#license)

### Requirements

GemDB Code is available from the
[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=gemtalksystems.gemdb) and,
for VSCodium and other compatible editors, from
[Open VSX](https://open-vsx.org/extension/gemtalksystems/gemdb).

**You need:**

- VS Code 1.101 or later. On a Mac, use the Apple Silicon build. On Linux, install VS Code from
  [code.visualstudio.com](https://code.visualstudio.com/download) (the `.deb` or `.rpm` package),
  not as a Snap, which is what Ubuntu's App Center installs. A Snap runs VS Code on an older copy of
  the system libraries than the database engine needs, so notebooks and the GemDB Shell cannot
  connect.
- A supported platform (see [Platform support](#platform-support)). On Linux, a glibc-based
  distribution; musl-based distributions such as Alpine are not supported.
- Permission to use `sudo` once if the operating system's shared-memory limit is below 1 GB. This is
  common on macOS and rare on Linux. The database does not start until the limit is raised. On
  Linux, `sudo` is also needed for the optional `RemoveIPC=no` setting (see
  [Changes that need your permission](#changes-that-need-your-permission)).
- Internet access to `dl.gemdb.com` for the one-time engine download.
- About 11 GB of free disk space on macOS, or about 12 GB on Linux, under `~/GemDB`, on a local
  disk. The database reserves its full 10 GB limit when it first starts, so your data does not need
  extra room. If your home directory is on a Network File System (NFS) mount, as it is on many shared
  Linux machines, see [Where things live](#where-things-live).
- At least 500 MB of free memory, and more as your data and the number of open notebooks grow.
- On Linux, `unzip`. Most distributions include it; if yours does not, install it with your package
  manager (for example, `sudo apt install unzip`).

**Needed only for some features:**

- `git`, for **Install Brain Freeze Demo**.
- An MCP client that supports the Streamable HTTP transport, and a free port on `127.0.0.1` (`50390`
  by default), for connecting an AI agent.

**You do not need:**

- A local Python installation. All Python runs inside the database, on the Python implementation
  that ships with the extension. GemDB Code never uses a Python installed on your machine.
- The Jupyter or Python extensions, or `ipykernel`. GemDB Notebooks use VS Code's built-in notebook
  support, so leave the built-in **Jupyter Notebook support** extension enabled. VS Code may offer
  to install Microsoft's Python extension when you open a notebook or Python file; GemDB Code does
  not need it.
- Node.js. The `gemdb` command runs on VS Code's own runtime.
- `pip` or a virtual environment. There is no package installation step. When you run
  `gemdb main.py`, `main.py` can import any other `.py` file in its folder, such as
  `from tasks import TaskList`, without changing `sys.path`.

### Platform support

| Platform             | Status        |
| -------------------- | ------------- |
| macOS, Apple Silicon | Supported     |
| Linux, x86-64        | Supported     |
| Linux, ARM64         | Supported     |
| macOS, Intel         | Not supported |
| Windows              | Not supported |

GemDB Code ships its Python runtime with a native library built for each platform's database engine,
so the extension is published per platform, and every supported platform is built and tested on its
own architecture. On an unsupported platform, the Marketplace still lists GemDB Code but marks it as
not available for that platform, and you cannot install it.

### Setup and permissions

#### How setup runs

In a local VS Code window, setup starts on its own the first time the extension activates on a
machine. GemDB Code downloads the database engine (about 170 MB on macOS, about 470 MB on Linux) and
creates one database under `~/GemDB`. In a remote window (SSH, WSL, dev containers), or after you
cancel setup, click **Set Up GemDB** in the GemDB Code sidebar, or run **GemDB: Set Up GemDB** from
the Command Palette.

You can cancel the download. Canceling keeps what has already been downloaded, and **Set Up GemDB**
picks up from there.

The first time the database starts, usually right after setup, GemDB Code installs Python support
into it. This takes a few minutes and shows its progress in a notification. If the database cannot
start yet, this happens the first time you open a shell or run a notebook cell instead.

When a GemDB Code update ships newer Python support, GemDB Code installs it into your database the
next time the database starts or you run Python, without prompting you. What you have stored keeps
working: dates and times, decimals, tuples and sets, enum members, and instances of your own classes
keep their types, and modules you deployed into the database are rebuilt in place, so stored objects
keep their classes. Two exceptions remain. If the update changes the base classes of a class you
have stored instances of, importing its module raises an error that names the class and the
`gemdb.schema.rebase(...)` call that moves those instances onto the new class. And a class statement
inside a function (other than `collections.namedtuple`) makes a new class each time its module is
rebuilt, so instances stored before the update keep the old class. To keep the current version
until you choose, turn off `gemdb.reinstallPythonOnUpdate`; **GemDB: Reinstall the Python Execution
Engine** then installs the update when you run it.

#### Changes that need your permission

GemDB Code automates what is inert and reversible: files under `~/GemDB`, starting the database
(shown in the GemDB Code sidebar and the status bar, and stopped with one click), and adding `gemdb`
to VS Code's terminals (removed when you disable the extension). For anything persistent or
machine-wide, it prompts you and waits for your permission:

- **Raising shared memory** needs `sudo` and changes the machine for all software. GemDB Code checks
  whether the operating system's shared-memory limit is at least 1 GB when setup starts, while the
  engine downloads, and again each time the database starts. If the shared-memory setting is
  insufficient, GemDB Code prompts you for permission to raise the limit. This is often needed on
  macOS; most Linux systems already allow enough. When you choose **Configure**, GemDB Code opens a
  terminal where you type your password yourself. After the script runs, GemDB Code checks again. If
  shared memory is still below 1 GB, it shows an error and the database does not start. If you
  choose **Cancel**, the database cannot start, and the **Shared memory** row in the GemDB Code
  sidebar shows that the database cannot start until it has more shared memory. To address this
  requirement, start the database again, click that row, or run **GemDB: Configure Shared Memory**
  from the Command Palette.
- **On Linux, keeping the database running after you log out** needs systemd's `RemoveIPC=no`, which
  also needs `sudo`. This change is recommended but not required: the database starts without it. If
  the shared-memory dialog appears, it lists this change as recommended, and GemDB Code runs it in
  its own terminal. Otherwise, click the **Survives logout** row in the GemDB Code sidebar, or run
  **GemDB: Keep the Database Running After Logout** from the Command Palette. The change takes
  effect at once. If systemd cannot load it straight away, the row stays and reads **not yet
  applied** until you restart your computer.

#### Your shell profile and AI clients

GemDB Code never edits your shell profile. For the line to add to it, see
[The `gemdb` command](#the-gemdb-command).

AI client configuration is different: GemDB Code sets it up for you where it can, so each client
connects to the right MCP server. In VS Code, it registers the server automatically. For Claude
Code, it runs Claude Code's own `claude mcp add` command for the open folder and shows you how to
undo it. For Claude Desktop and Cursor, it copies a JSON snippet with the server's address for you
to merge into that client's configuration file. See
[Connect an AI agent](#connect-an-ai-agent).

#### Trust `~/GemDB`

GemDB Code installs the Brain Freeze demo and its other folders under `~/GemDB`, and VS Code opens
any folder you have not trusted in Restricted Mode. So by default, GemDB Code's folders open in
Restricted Mode. There, you can use the GemDB Code sidebar and start or stop the database, but you
cannot run Python: notebook cells, **Run Python File in GemDB**, **Debug Python File in GemDB**,
and the GemDB Shell all wait until
you trust the folder, and connecting Claude Code needs a trusted folder too.

To work with GemDB Code, trust `~/GemDB` once: run **Workspaces: Manage Workspace Trust** from the
Command Palette and add `~/GemDB` to your trusted folders. VS Code also trusts its subfolders, so
the Brain Freeze demo and anything else GemDB Code installs there are covered, and no other folder
is affected. If you have not done this yet, VS Code prompts you the first time you run Python in one
of these folders. Choose **Trust Folder & Continue** to trust that folder.

### The guided walkthrough

The walkthrough, **Get Started with GemDB Code**, takes you through setup, the GemDB Shell, a
notebook, exploring a real application, and stopping the database. VS Code opens it automatically
only the first time you install GemDB Code. To open it again:

1. Open the Command Palette (Ctrl+Shift+P, or Cmd+Shift+P on macOS), type `Open Walkthrough`, and
   choose **Welcome: Open Walkthrough...**.
2. From the list, choose **Get Started with GemDB Code**. It is labeled **GemDB Code**, and you can
   type `GemDB` to narrow the list.

### The GemDB Code sidebar

Click the **GemDB Code** icon in the Activity Bar, on the far left of VS Code. The Primary Side Bar
then shows the **GemDB** view, which this page calls the GemDB Code sidebar. Its rows show whether
the database is **Running** or **Stopped**, the database engine version, the database, how much of
its space is used (**Space**), whether it is recording statistics (**Statistics**), Python support,
AI agent access, and shared memory. Click **Space** to collect garbage now, as described in
[Database space and garbage collection](#database-space-and-garbage-collection). Click
**Statistics** to open the newest statistics file in GemDB Stats, GemTalk's statistics viewer. The
database records its statistics every 20 seconds to `~/GemDB/db/stat`, one file a day, and deletes
files after 14 days.

On Linux, a **Survives logout** row appears when `RemoveIPC=no` is not set. Click it to set it. Once
a notebook in this window has started a session by running a cell, a **Sessions** row also appears;
if you do not see it, click **Refresh** (↻). See [Sessions](#sessions).

The buttons along the top of the sidebar are:

- **Start GemDB** (▷) or **Stop GemDB** (■), depending on whether the database is running
- **Open GemDB Shell** (`>_`) and **New GemDB Notebook** (the notebook icon)
- **Refresh**
- **⋯**, a menu with everything else, including **Connect an AI Agent to GemDB** and **Uninstall
  GemDB**

The commands are also in the Command Palette (Ctrl+Shift+P, or Cmd+Shift+P on macOS), where each
name starts with **GemDB:**. Type `GemDB` there to list them. This page gives each command's sidebar
label, and uses the **GemDB:** form for commands that are only in the Command Palette. For the full
list, see [What commands does GemDB Code add?](#what-commands-does-gemdb-code-add).

While the database is running, the status bar at the bottom of the window also shows **GemDB**, and
clicking it stops the database.

### Start and stop the database

The database keeps running in the background after you close VS Code, so your data stays available
to scripts, terminals, and agents. When the extension activates, GemDB Code starts the database if
it is set up and you have not stopped it yourself, so your first notebook cell does not have to
wait. Running Python also starts the database if it is not running.

If you stop the database yourself, with the **Stop GemDB** button in the GemDB Code sidebar or the
status bar, it stays stopped until something needs it again: you start it, you run Python in VS Code
or with the `gemdb` command, or an agent inside VS Code uses the MCP server. A database that stopped
for any other reason, such as a reboot, starts again the next time the extension activates.

When you stop the database, GemDB Code closes the sessions this window holds (its notebooks) and
stops the MCP server. Anything those sessions have not committed is lost, so commit before you stop.
If another session is still logged in, such as a GemDB Shell or a notebook in another window, GemDB
Code prompts you for approval before disconnecting it.

### Sessions

A _session_ is one logged-in connection to the database, with its own uncommitted changes. The
database that GemDB Code installs allows 10 sessions at once, and the database's own background
processes use some of them. Each GemDB Shell, each notebook that has run a cell, each running
`gemdb` script, and each connected AI agent uses one session. GemDB Code itself holds one, and so
does the MCP server while it runs.

If you run out of sessions, GemDB Code shows an error that names the session in this window that has
been idle longest. Close a notebook or a GemDB Shell to free one. Once a notebook in this window has
run a cell, click **Refresh** (↻) at the top of the GemDB Code sidebar to see a **Sessions** row. It
shows how many sessions this window holds, and hovering over it lists each notebook and how long it
has been idle.

To see every session on the database, not only this window's, click the **Sessions** row, or choose
**Show Database Sessions** from the **⋯** menu while the database is running. The tab that opens
shows what each session is (a notebook, a GemDB Shell, another window, the MCP server, or one of the
database's own background processes), how old its view of the data is, and which one is holding back
garbage collection. It reads when it opens and when you press **Refresh**, never on a timer, because
each read is a brief login as the database administrator, and the database allows only 10 sessions
at once. **Stop…** on a row asks you to confirm first, as **Stop a Database Session…** does.

GemDB Code refreshes a session that has been idle for 10 minutes and has no uncommitted changes, so
the session does not hold back garbage collection. It never changes a session that has uncommitted
changes. To stop a session you do not need, choose **Stop a Database Session…** from the
sidebar's **⋯** menu. It lists every session, with the ones holding back garbage collection first,
and stops the one you pick after you confirm. Anything that session had not committed is lost.

### Database space and garbage collection

The database that GemDB Code installs is limited to 10 GB by the license that comes with it. It
reserves all 10 GB on disk when it first starts. The **Space** row in the GemDB Code sidebar shows
how much of that space your data uses. When your code stops using an object, the database keeps the
object until a collection removes it; this unused data is _garbage_. GemDB Code collects garbage on
a schedule, and again whenever less than 2 GB is left. To collect now, click the **Space** row, or
choose **Collect Garbage Now** from the sidebar's **⋯** menu. You cannot start a collection from
Python. In a script, a notebook cell or the GemDB Shell, `gemdb.admin.garbage_collect()` raises a
security error, because Python runs as a database account that does not have that privilege. Use
**Collect Garbage Now** instead. A collection can take from about a minute to several minutes, and
objects you just removed may need more than one collection before they are gone.

If the database runs out of the space it keeps free, GemDB Code warns you at once. After about three
minutes, the database starts stopping sessions that hold back its space, and what they have not
committed is lost. Commit your work when you see the warning.

### Python in the database

Your code does not talk to the database over a connection: its objects _are_ the database's objects.
Put dictionaries, lists, or instances of your classes under `gemdb.root` and commit. They are stored
as they are, and they persist across sessions and restarts. There is no object-relational mapper
(ORM), mapping layer, or serialization step between your code and the database. Every commit is an
ACID transaction, and each shell, notebook, and agent works in its own consistent view of the data.

Python runs inside the database on Grail, GemTalk Systems' implementation of Python for GemDB.
Python in the database matches CPython 3.14. Most of the standard library works, and `sqlite3` is
not available. Grail's documentation lists what is supported:
[standard library coverage](https://github.com/GemTalk/Grail/blob/main/docs/Stdlib_Gaps.md) and
[popular packages](https://github.com/GemTalk/Grail/blob/main/docs/Package_Census.md).

For example, a short session in the GemDB Shell looks like this:

```pycon
GemDB Shell — Python inside the database. This terminal is its own session.
Ctrl+C interrupts · exit() or Ctrl+D leaves
>>> import gemdb
>>> gemdb.root["customers"] = [{"name": "Ada", "orders": [1042, 1043]}]
>>> gemdb.commit()
>>> gemdb.root["customers"][0]["name"]
'Ada'
```

Close the shell, open a new one, and `gemdb.root["customers"]` is still there. The same code works
in a GemDB Notebook cell, or in a file you run with `gemdb <your-file>.py` in a VS Code terminal.
Plain `python3` cannot import `gemdb`, because the module lives inside the database.

| Call                   | What it does                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `gemdb.root`           | The persistent root, a dictionary                                                                               |
| `gemdb.commit()`       | Makes this session's changes permanent; raises `ConflictError` if another session got there first               |
| `gemdb.abort()`        | Discards this session's uncommitted changes                                                                     |
| `gemdb.refresh()`      | Takes a fresh view to see other sessions' commits; raises `PendingChangesError` if you have uncommitted changes |
| `gemdb.needs_commit()` | Whether this session has changes that a commit would write                                                      |
| `gemdb.transaction()`  | A `with` block that commits when it finishes and aborts on an exception                                         |

```python
import gemdb

with gemdb.transaction():
    gemdb.root["visits"] = gemdb.root.get("visits", 0) + 1
```

`gemdb.transaction()` raises an error instead of starting if the session already has uncommitted
changes. Commit or abort them first.

Each session sees other sessions' commits after its own `refresh()`, `abort()` or `commit()`.

### The `gemdb` command

Setup writes a shell command to `~/GemDB/bin/gemdb` that behaves like CPython's command line, backed
by the database:

```sh
gemdb hello.py          # like python3 hello.py
gemdb -c 'print(1+1)'   # like python3 -c
gemdb -m some.module    # runs a module
gemdb                   # the GemDB Shell
```

Terminals you open in VS Code already have `gemdb` on their PATH. GemDB Code removes it again if you
disable the extension. To use `gemdb` in terminals outside VS Code, add this line to your shell
profile (adjust the path if you changed `gemdb.rootPath`):

```sh
export PATH="$HOME/GemDB/bin:$PATH"
```

The command needs no environment setup, and it starts the database if the database is not running.
Exit codes work the way scripts expect: 0 on success, 1 on an uncaught exception (Python's traceback
prints), 2 for a missing file, 130 when you stop the script with Ctrl+C (only `KeyboardInterrupt`
prints), and `sys.exit()` behaves as in CPython.

`input()` works in scripts, the GemDB Shell, and notebooks. A script reads stdin, and the GemDB
Shell reads its own prompt line, where Ctrl+C raises `KeyboardInterrupt` and Ctrl+D raises
`EOFError`. `print()` streams, so output appears while the code is still running.

With no arguments, `gemdb` opens the **GemDB Shell**, the same program that the **Open GemDB Shell**
button opens in a terminal. Each shell is a separate session. Use `exit()` or Ctrl+D to leave.

To run the Python file in the active editor, use the Run button's menu (▷ with an arrow) at the top
right of the editor, or **GemDB: Run Python File in GemDB** in the Command Palette.

To debug it, choose **Debug Python File in GemDB** from the same menu. The file runs as `__main__`
in a session of its own, with its output in a **GemDB Debug** terminal, and `breakpoint()` opens
Run and Debug on the file just as it does on a notebook cell: the call stack, each frame's locals,
the file's globals, **Add to Persisted Objects…** and **Add Stack to Persisted Objects…**. The
session lasts as long as the terminal, so **Commit** and **Abort** in Persisted Objects work after
the run ends; closing the terminal ends the session and discards what it did not commit. Ctrl+C in
the terminal stops the run.

Red dots work in `.py` files: click in the gutter beside a line, and a run that reaches it pauses
there and opens Run and Debug, the same as `breakpoint()`. That holds for Debug Python File and for a
notebook cell that calls into a `.py` module. A dot also works in a module the run imports, and one
added while paused stops the run later on. Not supported yet: dots with a condition, hit count or
log message (they never stop the run, and the debugger says so), dots in notebook cells, and dots
in a class defined inside a function. A line that only returns a name, like `return x`, has no
code to stop at, so its dot stays hollow. A dot on the first line of a `for` loop's body also stops
once just before the loop's first pass. Run Python File in GemDB has no debugger, so it runs straight
past them.

### Build an application on GemDB

A GemDB application is a Python program that you run with `gemdb`. Keep your objects under
`gemdb.root` and commit when a change is complete. This example has two files in one folder.
`tasks.py`:

```python
from dataclasses import dataclass, field
from datetime import datetime

@dataclass
class Task:
    title: str
    created: datetime = field(default_factory=datetime.now)
    done: bool = False

class TaskList:
    def __init__(self):
        self.tasks = []

    def add(self, title):
        self.tasks.append(Task(title))
```

`main.py`:

```python
import sys
import gemdb

gemdb.use_namespace("todo")

from tasks import TaskList

if "todo" not in gemdb.root:
    gemdb.root["todo"] = TaskList()
todo = gemdb.root["todo"]
if len(sys.argv) > 1:
    todo.add(sys.argv[1])
    gemdb.commit()
for task in todo.tasks:
    print(task.title, task.created.strftime("%Y-%m-%d"))
```

Run `gemdb main.py "buy milk"`, then `gemdb main.py "call James"`. The second run lists both tasks.

- Arguments arrive in `sys.argv`, as they do with `python3`.
- Imports work for any `.py` file in the same folder as the file you run. That folder is
  already on the import path, so `from tasks import TaskList` needs no setup. If two programs in one
  database each have a different `tasks.py`, see [Modules and namespaces](#modules-and-namespaces).
- Changes to stored objects are picked up by the next `gemdb.commit()`. Appending to a stored
  list needs no assignment back into `gemdb.root`. `gemdb.needs_commit()` says whether a commit has
  anything to write.
- Uncommitted changes are lost. A program that ends without calling `gemdb.commit()` or
  `gemdb.abort()` discards what it changed.
- A stored object keeps its class in the database. When you edit a class and run your program,
  the edited file updates the class stored under the same module name, and objects you stored
  earlier use the new methods. The update lasts only if the program commits. Without a commit, the
  new code applies only while the program runs.
- An object keeps the attribute values it was saved with. `__init__` runs once, when you create
  the object. An attribute you add to `__init__` later is missing from objects you stored before.
  Give it a default on the class (`done = False`) instead. An object without the attribute reads the
  class value, as in Python, and assigning to it gives that object its own value.
- Two sessions that change the same object conflict. The second `gemdb.commit()` raises
  `gemdb.ConflictError`, and its message says that `gemdb.abort()` discards your changes. To retry,
  put the change in a `with gemdb.transaction():` block, which discards a failed attempt:

```python
for attempt in range(5):
    try:
        with gemdb.transaction():
            gemdb.root["todo"].add("buy milk")
        break
    except gemdb.ConflictError:
        pass
```

#### Modules and namespaces

Give each application its own namespace. Without a namespace, GemDB treats a module name as
belonging to the whole database. If you have two programs, each with a file named `tasks.py`, the
second program's `import tasks` raises `ImportError`, because the database already holds a different
module named `tasks`. A namespace gives each application its own modules and its own `gemdb.root`,
so two files named `tasks.py` do not conflict with each other, and an application in one namespace
does not see the data of another. This includes data your application stored before you added a
namespace: it stays in the default root, and the namespace starts empty.

Import `gemdb`, call `gemdb.use_namespace("my-app")`, and only then import your modules,
including `tasks`:

```python
import gemdb

gemdb.use_namespace("my-app")

from tasks import TaskList
```

Call it at the top level of the entry file, not inside a function, where it raises an error.

The name can be any text that is not empty, and capitals matter: `my-app` and `My-App` are different
namespaces.

In Python you can run any file at any time. GemDB saves your modules in the database and keeps track
of them by name. It also associates each namespace with the entry file you run. In `gemdb main.py`,
`main.py` is the entry file, and the files it imports, such as `tasks.py`, are its modules. If you
run a different entry file in the same namespace, the second command raises an `ImportError` that
names `__main__`. This happens with a second program such as `gemdb admin.py`, and with a test
script such as `gemdb check.py`, even if it only reads data. Invoking `gemdb -c` also causes it,
because it runs your code as a separate file. Editing `main.py` and running it again works as
expected. Setting the namespace with the `GEMDB_NAMESPACE` environment variable does not let a
different file run in the same namespace.

Run your application from one entry file, such as `main.py`, and put everything it does behind that
file. A program that serves requests, such as a web server, already works this way. For a program
with several tasks, choose the task with a command-line argument. For example, a `main.py` that
reads `sys.argv[1]` as the task name could take these two commands:

```sh
gemdb main.py add "buy milk"
gemdb main.py list
```

To look at the namespace's data from the GemDB Shell or through the MCP server, call
`gemdb.use_namespace("my-app")` first.

### Packages

The **Packages** view in the GemDB Code sidebar shows the Python deployed in your database, and how
each module stands against its file. A module is deployed once you import it and commit: the
database then holds it for every session.

Your own modules come first, by app (**Default** is the namespace you get without
`gemdb.use_namespace()`), then by project (the folder holding the nearest `pyproject.toml`, or the
folder of the top-level package), then by package. Each module says one of:

- **matches file**: the file is what is deployed
- **file changed since deploy**: importing it again would rebuild it
- **edited in the database**: something rebound one of its functions or globals and committed, so
  it matches no file; the tooltip names what was edited
- **file not found**: its file was deleted or moved (**file not on this machine** for an external
  database)

A package or app shows the most urgent status beneath it. Click a module to compare the deployed
source with its file, or to open the file; the buttons on a row do each of those, and **Show Deployed
Source** opens what the database holds.

Below your code, collapsed, are the Rowan projects loaded in the database: **Runtime** is what GemDB
Code installs for Python to run on (Grail, with its Python standard library, and the MCP server, when
it is on), and **System** is what came with the database engine. Each shows the commit it was loaded
from, with `*` when Rowan reports it changed since it was loaded.

The view reads the database when it is shown, when the database starts or stops, after a notebook
cell, and when a GemDB Shell or a file run closes. Saving a file, or coming back to VS Code after
editing one elsewhere, updates its status without reading the database. **Refresh** (↻) reads again
now. The view changes nothing in the database.

### Notebooks

GemDB Notebooks are ordinary `.ipynb` files. A notebook you create with **New GemDB Notebook** uses
the **GemDB (Python in the database)** kernel automatically. To run another `.ipynb` file in the
database, select that kernel from the kernel picker at the top right.

- Variables are shared between the cells of a notebook. Running **GemDB: Clear Notebook Variables**
  from the Command Palette clears them without restarting the database. Uncommitted changes stay in
  the notebook's session; run `gemdb.abort()` to discard those too.
- `print()` output streams into the cell while the cell runs. `input()` opens an input box, and
  pressing Escape raises `KeyboardInterrupt`.
- Each notebook has its own session and its own transaction, so a commit in one notebook never
  commits another notebook's half-finished changes. Closing a notebook ends its session and discards
  anything it has not committed.
- A new notebook is untitled until you save it, and saving it for the first time starts a fresh
  session. Commit before you save, or save before you start work.
- Renaming a notebook from VS Code's Explorer keeps its session and variables. Renaming it outside
  VS Code, or using Save As, starts a new session.

### Debug a notebook cell

Call `breakpoint()` in a notebook cell to pause it. VS Code opens its debugger on the cell with no
setup. The Call Stack lists the function calls that led to the pause, and the paused line is
highlighted. Calling `breakpoint()` works the same way in **Debug Python File in GemDB**. In the
GemDB Shell and in **Run Python File in GemDB**, `breakpoint()` prints the file and line it was on,
and the code keeps running.

- **Continue** resumes the cell where it paused.
- **Stop** ends the cell, along with any cells queued after it.

Stepping is not supported yet. Red dots, the breakpoints you set by clicking beside a line number,
do not work in a notebook cell. They do work in a `.py` file you run with **Debug Python File in
GemDB**, and when a notebook cell calls into one. See [The `gemdb` command](#the-gemdb-command)
section for an explanation of how to debug a `.py` file and what red dots do not support yet.

#### Look at what the cell has

When a cell pauses, open **Variables** in Run and Debug. It can show two groups:

- **Locals** are the variables of the function the pause is in. This group appears only when the
  pause is inside a function.
- **Globals** are the names your notebook has defined.

Each row shows a name, a type and a value, such as `{int} 100`. A container also shows its size, such
as `{dict: 1} {'a': 1}`. **Copy Value** copies the value without the type and size.

Expand a row to look inside it:

- A list or dictionary opens to its items or entries.
- Any other object opens to its attributes: the ones it has itself, the ones it gets from its class,
  and its properties and slots.
- Functions, including an object's methods, are under **function variables**. Imported modules are
  under **module variables**. Names with double underscores, such as `__module__`, are under
  **special variables**.

#### Change a value

To change a value while the cell is paused, right-click its row in **Variables** and choose **Set
Value**. You can change a variable, an attribute, an item in a list, or a value in a dictionary.
Type a Python expression, such as `42` or `old_total + 1`. The cell uses the new value when you
click **Continue**.

The change stays uncommitted until you commit, like a change made in a cell. In the expression you
can use global variables, from any row, and local variables, from a row under **Locals**.

#### Run code at the pause

The **Debug Console** (in the bottom panel) runs Python while the cell is paused. So does **Watch**,
a panel in Run and Debug where you add an expression to see its value each time the cell pauses.
Type a line in the console and it runs in the function the pause is in. It can use that function's
local variables, its module's globals and Python's built-in names. The result opens like a row in
Variables.

- Names you create in the console last until the cell resumes.
- An error reads like a notebook traceback.
- If a line runs for a long time, a notification lets you stop it.
- A change you make to an object here stays uncommitted until you commit, as it would from a cell.
- If you paste code that starts with spaces, such as a block copied from a file, it still runs. The
  spaces that every line shares are removed first. This works in the Debug Console and for a Watch
  expression.

Right-click a row in Variables for two shortcuts:

- **Show in Debug Console** puts that object in the console. An object is shown with its attributes
  listed, and a list or dictionary as one row that you can open. The row's name is left at the
  prompt, or a single underscore (`_`) for a row nested inside another, ready for your next line.
- Choose **Evaluate with self…** to run an expression with `self` bound to that object, such as
  `len(self.history)`. The answer shows in the console.

#### Commands that start with %

A line in the Debug Console that starts with `%` is a GemDB command, not Python. Type `%` and the
console suggests them.

| Command                | What it does                                                                                                                                                                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `%persist p`           | Adds `p` to Persisted Objects. It is saved when the notebook commits.                                                                                                                                                                                             |
| `%persist expr as key` | Adds the result of any expression, under the key you give.                                                                                                                                                                                                        |
| `%inspect expr`        | Opens `p`, or any expression, in an Inspector (see [Inspect an object](#inspect-an-object)).                                                                                                                                                                      |
| `%pending`             | Lists the persisted objects the notebook's next commit writes, each by its path under `gemdb.root`. Ctrl+click a link to show it in Persisted Objects. It also counts a few records that Grail keeps outside `gemdb.root`, which Persisted Objects does not show. |
| `%commit`              | Commits the notebook.                                                                                                                                                                                                                                             |
| `%names`               | Lists the names you have bound in the console.                                                                                                                                                                                                                    |
| `%help`                | Lists all of these.                                                                                                                                                                                                                                               |

Two more things work in the console:

- `gemdb` is always available, so a line copied from Persisted Objects, such as
  `gemdb.root["orders"]`, works even if your program never imported it.
- Each object in Persisted Objects is available by its key. `o` is `gemdb.root["o"]`, unless the
  paused code has its own name `o`. `persisted.o` always reaches it, whatever `o` means, and a bare
  persisted name is labeled with where it came from. Type `persisted` to list them all. While you
  type a name, autocomplete offers `persisted.o` for each persisted entry it starts. Press Tab to
  take a suggestion.

#### Persisted Objects

The **Persisted Objects** view, under GemDB and in Run and Debug, lists the objects stored under
`gemdb.root`.

**Add an object.** Right-click a row in Variables and choose **Add to Persisted Objects…**. The
object goes in `gemdb.root` under the key you give (one is suggested), and is written at the
notebook's next commit. Until then its row reads "added, not persisted yet".

**Remove an object.** Right-click an entry and choose **Remove from Persisted Objects**. For an
object you added but have not committed, this drops the addition. For an entry you have already
committed, it deletes the entry from `gemdb.root` and commits the removal at once.

**Review entry contents.** Expand an entry to see what is in it, the same way you expand a row in
Variables: its attributes, or its items if it is a list or dictionary. You don't need a cell stopped
at a breakpoint to do this. Variables shows values only while a cell is paused, but Persisted
Objects works at any time. An entry you have committed is saved in the database, so you can open it
at any time, even after you close VS Code and open it again. An entry you added but have not
committed yet is not saved. It exists only in your notebook, so you can open it only while the
notebook is not running a cell.

**Long lists.** A list or dictionary longer than 500 items opens to ranges of 500: `[0 … 499]`,
`[500 … 999]`, and so on. Each range opens to its items. A list longer than 250,000 items opens to
ranges of 250,000 first, and each of those opens to ranges of 500. When `gemdb.root` has more than
200 entries, they show as ranges of 200.

To jump to an item, right-click a list, set or dictionary (or one of its ranges) and choose **Go to
Item…**. Type a position (a negative one counts from the end, and `[42]`, as the ranges write it,
also works) or a dictionary's key. The view opens down to that item and selects it. If it can't find
a key, it says so and how keys are written.

**Uncommitted changes.** Every notebook with uncommitted changes is listed below `gemdb.root`,
paused or not. Its row has **Commit** (✓) and **Abort** (↺) and a **Pending changes** group, which
lists the persisted objects pending the next commit. **Abort** discards all of the notebook's
uncommitted changes, not only the objects you added. Click an entry in Pending changes to go to it
under `gemdb.root`, where it is marked **M**. Hover over it to see what changed. Right-click it and
choose **Revert to Committed Value** to undo the change; VS Code asks you to confirm. If the view
still shows a change you reverted, click **Refresh** (↻). The view's title bar always has **Commit**
and **Abort** for the notebook you are working in.

#### Save a paused stack

To keep a paused cell as it is, right-click a row in the Call Stack and choose **Add Stack to
Persisted Objects…**. VS Code suggests a key under `gemdb.root` for it. The stack is saved like any
other object you add to Persisted Objects: it is written at the notebook's next commit.

After you commit, you can reopen the saved stack in the debugger: right-click it in Persisted
Objects and choose **Open Saved Stack in the Debugger**. When nothing is running, you can also click
**Restore a Saved Stack…** in Run and Debug.

The reopened stack has its own Debug Console, and it works on the saved objects. You can call a
method, bind a name, change an object, or `%persist` one. A change stays uncommitted until you run
`%commit`, which overwrites what was saved. When you close the stack with a change pending, VS Code
asks whether to commit it. If you click **Cancel**, the change is discarded and the stack stays as
it was saved.

#### Inspect an object

An Inspector shows one object in detail, in its own tab beside the editor. Use it when a row in
Variables is too small to show what you need. The tab holds a strip of columns, one object per
column.

**Open one.** Right-click a row in Variables, Watch or Persisted Objects and choose **Inspect**. Or
type `%inspect` and a name or expression in the Debug Console, such as `%inspect p`.

**Tabs.** Each column has tabs for what the object has, so they differ from one object to the next.
A list has **Items**, **Repr**, **Class** and **Evaluate**. A dictionary has **Entries** instead of
Items, and an integer has neither.

- **Attributes**: the object's attributes, grouped as in Variables.
- **Items** or **Entries**: the contents of a list or dictionary, 100 at a time, with a box to jump
  to a position or a key.
- **Repr**: the object's full text form, and its `str()` when that is different.
- **Class**: the object's class, with its module and base classes, and four sub-tabs: **Methods**,
  **Attributes**, **MRO** (the order Python searches classes for a name) and **Docstring**.
- **Evaluate**: type Python and it runs with `self` standing for the object. **Display It** shows
  the answer, **Execute It** runs it without showing one, and **Inspect It** opens the answer in a
  new column. Shift+Enter does Display It. Ctrl+K D, E and I do the three (Cmd+K on macOS).

**Move around.** Right-click a row for **Inspect**, which opens its object in a new column, or
**Dive Here**, which opens it in the same column. ‹ and › go back and forward. The header of each
column shows the Python that reaches the object, such as `self[:2][0]`. **Copy as Expression**
copies it. The header also shows the object's OOP (its identifier in the database) and a
**committed** or **not committed** badge.

**After the cell resumes.** The Inspector keeps working after the cell continues, and between cells.
If the notebook is busy running a cell, the Inspector tells you to refresh once it finishes. Click ↻
to read the object again.

**Change something.** Choose **Edit Value…** to change a row. Type a Python expression, as in the
Evaluate tab. A ↺ appears next to the new value, and clicking it returns the previous value. To add
the object under `gemdb.root`, choose **Add to Persisted Objects…** in a row's menu or at the top
right of a column.

An object you open from a committed entry in Persisted Objects can't be changed there, because
nothing would commit the change. It offers neither **Edit Value…** nor **Add to Persisted
Objects…**. Evaluate still reads the object, and anything an Evaluate line changes is thrown away.
To change the object, open it from a notebook.

### Connect an AI agent

GemDB Code includes an MCP server, which lets an AI agent such as Claude Code work in your database
on your behalf. Because your data is made of Python objects, the agent works with it by running
Python in the database: for example, to answer a question about your data or to add an attribute to
a class. It can also list what is stored, search for classes and methods, define classes and
methods, and commit changes. The server accepts connections only from programs on your computer
(`127.0.0.1`), so nothing on your network can reach your database through it.

The MCP server is off by default. Turning it on does not start anything by itself: it sets GemDB
Code to run the server whenever the database is running. The server starts when the database starts,
and stops when the database stops.

To connect Claude Code:

1. Open the folder you want Claude Code to work in, such as the
   [Brain Freeze demo](#the-brain-freeze-demo).
2. From the GemDB Code sidebar's **⋯** menu, choose **Connect an AI Agent to GemDB**. The first
   time, a dialog prompts you to turn the MCP server on. Choose **Turn It On**. GemDB Code starts
   the database, and with it the server, if they are not already running.
3. From the list of clients, choose **Claude Code**. GemDB Code runs Claude Code's `claude mcp add`
   command for that folder, and then shows you both the command it ran and the command that undoes
   it.
4. Start a new Claude Code conversation in that folder: run `claude` again in a terminal, or start a
   new conversation in the Claude Code panel. Claude Code reads its list of servers only when a
   conversation starts, so a conversation that was already open does not see GemDB.

About the Claude Code connection:

- **It applies to that folder only.** Claude Code conversations in other folders do not connect to
  GemDB. This is intentional: each connected conversation uses one of the database's limited
  sessions (see [Sessions](#sessions)).
- **The database must be running.** If you stop the database, restart it from the sidebar before you
  use Claude Code.
- **If you change the server's port** (`gemdb.mcp.port`), run **Connect an AI Agent to GemDB** again
  in that folder. GemDB Code prompts you before it replaces the old entry.
- **If GemDB Code cannot run the command,** because no folder is open or the `claude` command cannot
  be found, it copies the command for you to run from a terminal prompt in that folder. If the
  folder is not trusted, it shows a warning instead: choose **Manage Workspace Trust** to trust the
  folder, then connect again, or choose **Copy the Command** to run it yourself.

  ```sh
  claude mcp add --transport http gemdb http://127.0.0.1:50390/mcp
  ```

Connecting other AI clients:

- **Agents inside VS Code**, such as GitHub Copilot in agent mode, need no setup to connect to the
  MCP server. Once the server is on, it appears in VS Code's MCP server list. If the database is
  stopped when one of these agents tries to use it, GemDB Code starts it.
- **Claude Desktop and Cursor**: choose that client in step 3 instead. GemDB Code copies a JSON
  snippet for you to merge into that client's configuration file. Like Claude Code, these clients
  need the database to be running.
- **Any other MCP client** that supports the Streamable HTTP transport: choose **Something else** to
  copy the server's URL.

Keep the following in mind:

- **Each connected client gets its own session**, so agents never see each other's uncommitted work.
  Agents take sessions from the same limited pool as your notebooks and shells (see
  [Sessions](#sessions)), and the server itself holds one more.
- **A client that disconnects badly keeps its session for up to 30 minutes**, and reconnecting
  counts as a new client. An agent that repeatedly crashes and retries can use up every session and
  leave you unable to log in until those sessions are released. Stopping the database, or choosing
  **Restart the MCP Server** from the sidebar's **⋯** menu, releases them immediately. This is why
  the server is off by default.
- **A connected agent can change and commit data, and define code**, because running Python in your
  database is most of the point. Clicking the **Agent write access** row in the sidebar, or running
  **GemDB: Toggle Read-Only Access for AI Agents**, logs agents in as a database user that cannot
  commit. They can still read everything and run code, but nothing they do is saved. Switching it
  restarts the MCP server, which disconnects connected agents, and the first time you turn it on,
  GemDB Code adds an `McpReadOnly` user to your database.

### The Brain Freeze demo

To explore a working application, choose **Install Brain Freeze Demo** from the **⋯** menu in the
GemDB Code sidebar. It clones [brain-freeze](https://github.com/GemTalk/brain-freeze), a Flask app
whose data, classes, and views all live in the database, into `~/GemDB/brain-freeze`, opens it, and
shows its README. Running it again opens the copy you have rather than replacing it. The command
needs `git`.

### Where things live

Everything GemDB Code creates is under one directory, `~/GemDB` by default (`gemdb.rootPath`):

| Path                                 | What it is                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `db/`                                | Your database, the only irreplaceable part                                                                 |
| `GemStone64Bit<version>-<platform>/` | The database engine                                                                                        |
| `grail/`                             | The Python runtime library and native shim                                                                 |
| `mcp/`                               | The MCP server and the scripts for starting it yourself, created the first time you turn on the MCP server |
| `bin/`                               | The `gemdb` command                                                                                        |
| `brain-freeze/`                      | The Brain Freeze demo, if you installed it                                                                 |
| `locks/`, `log/`, `mcp-router.json`  | Bookkeeping for the engine and the MCP server                                                              |

The directory must be on a local disk. The database engine refuses to open its files on an NFS
mount, so on a machine whose home directories are NFS mounts, `~/GemDB` cannot hold the database.
GemDB Code checks before setup downloads anything: if the directory is on NFS, it stops and offers
**Choose a Local Folder…**, which sets `gemdb.rootPath` to a `GemDB` folder inside the one you pick
and sets GemDB Code up there. To choose a location yourself, set `gemdb.rootPath` in your User
settings before you set up.

Avoid a folder that a sync service such as iCloud Drive, OneDrive, or Dropbox copies, too. That is
why the default is `~/GemDB` rather than `~/Documents/GemDB`: `~/Documents` is commonly synced, and
letting a sync daemon copy a live database out from under the engine corrupts it.

### GemDB Code updates and associated data

Each GemDB Code release is tied to a database engine version. A newer engine cannot open a database
an older one wrote as it stands, so when an update moves to a newer engine version, GemDB Code
upgrades the database in place, for the engine versions it knows how to upgrade from. Do not delete
your database when the engine changes.

The first time you start the database after such an update (**Start GemDB**, a notebook cell, the
GemDB Shell, or running or debugging a file), GemDB Code asks before it changes anything. If you
agree, it stops the database, copies it beside itself (for example to
`~/GemDB/db/data/extent0.dbf.pre-4.0.0.a5`), upgrades it, and then installs Python support and the
MCP server again. The upgrade itself takes about a minute, and reinstalling Python support a few
minutes more. The copy needs about as much free disk as the database, plus 1 GB, and GemDB Code
checks for it first. If the upgrade fails, GemDB Code puts the copy back, says so, and does not start
the database. The copy is kept until you delete it; once you are happy with the upgraded database,
delete it to get the space back. If you decline, nothing changes and the database does not start
until you agree. When the database starts on its own, or for an AI agent, GemDB Code does not
upgrade it; it shows a warning with an **Upgrade Database…** button instead.

A database whose engine version GemDB Code cannot upgrade from, such as one created by GemDB Code
1.8.0 or earlier, still cannot be opened. GemDB Code then shows a message before it starts the
database, naming the directory to remove. Removing that directory deletes everything stored in the
database. VS Code updates extensions automatically, so an update can arrive without you choosing
it. To decide when GemDB Code updates, clear **Auto Update** on its page in the Extensions view.

Changing the engine version yourself with the `gemdb.engineVersion` setting has the same effect: a
version GemDB Code can upgrade to is offered the upgrade, and any other is refused.

<!-- Restore once there is a supported export path:
To keep your data, copy out anything you need before you update GemDB Code.
-->

### Settings

The default GemDB Code settings are designed to work on most systems, so most users do not need to
change them. These include settings for locating where GemDB Code stores files, updating Python
support, collecting garbage, recording statistics, and setting up the MCP server for AI agents.

If you want to review them, open VS Code's Settings (Ctrl+, on Linux, or Cmd+, on macOS) and search
for `gemdb`, or go to **Extensions** > **GemDB Code** in the list on the left. If you need to
customize your setup, change them in your **User** settings. They apply to the one GemDB database on
this computer, so a value set in a workspace or folder is ignored, and Settings Sync does not copy
them to other computers. The following table lists all of the settings and the defaults.

| Setting                                            | Default         | What it does                                                                         |
| -------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------ |
| `gemdb.rootPath`                                   | `~/GemDB`       | Where GemDB Code keeps everything; must be on a local disk                           |
| `gemdb.engineVersion`                              | _(empty)_       | Advanced: override the pinned engine version                                         |
| `gemdb.reinstallPythonOnUpdate`                    | `true`          | Install the Python support a GemDB Code update ships into your database by itself    |
| `gemdb.maintenance.garbageCollectionIntervalHours` | `24`            | Hours between scheduled garbage collections; `0` collects only when space runs short |
| `gemdb.maintenance.abortIdleSessionsAfterMinutes`  | `10`            | Minutes before an idle session with no uncommitted changes is refreshed              |
| `gemdb.statistics.collect`                         | `true`          | Whether the database records its statistics for GemDB Stats                          |
| `gemdb.statistics.intervalSeconds`                 | `20`            | Seconds between recordings                                                           |
| `gemdb.statistics.keepDays`                        | `14`            | Days before a statistics file is deleted                                             |
| `gemdb.mcp.enabled`                                | `false`         | Run the MCP server, so AI agents can reach your database                             |
| `gemdb.mcp.port`                                   | `50390`         | The port it listens on, always on `127.0.0.1`                                        |
| `gemdb.mcp.readOnly`                               | `false`         | Log agents in as a database user that cannot commit                                  |
| `gemdb.externalDatabase.gemstone`                  | _(empty)_       | Advanced: use a database someone else runs, whose engine is here                     |
| `gemdb.externalDatabase.globalDirectory`           | `/opt/gemstone` | That database's lock directory (`GEMSTONE_GLOBAL_DIR`)                               |
| `gemdb.externalDatabase.stone`                     | `gs64stone`     | Its stone                                                                            |
| `gemdb.externalDatabase.netldi`                    | `gs64ldi`       | Its NetLDI                                                                           |
| `gemdb.externalDatabase.user`                      | `DataCurator`   | The account GemDB Code logs in as                                                    |
| `gemdb.externalDatabase.passwordFile`              | _(empty)_       | A file holding that account's password                                               |

Before you change the following settings, note these important details:

- **`gemdb.rootPath`**: GemDB Code does not move anything when you change it. Your existing database
  stays in the old directory, and the new one starts empty, so stop the database first, then run
  **Set Up GemDB** in the sidebar to set up the new location. Changing it also closes every
  notebook's session.
- **`gemdb.engineVersion`**: a database created by a different engine version cannot be opened
  unless GemDB Code can upgrade it in place. See
  [GemDB Code updates and associated data](#gemdb-code-updates-and-associated-data) before you
  change it.
- **`gemdb.statistics.*`**: changes take effect the next time the database starts.
- **`gemdb.mcp.enabled`**: if you turn it on here rather than with **Connect an AI Agent to GemDB**,
  the server starts the next time the database starts or you run Python.
- **`gemdb.mcp.port`**: after changing it, choose **Restart the MCP Server** from the sidebar's
  **⋯** menu, and update the URL in any external client you connected.
- **`gemdb.mcp.readOnly`**: changing it restarts the MCP server, which disconnects connected agents.
- **`gemdb.externalDatabase.*`**: for a machine where an administrator runs the database — a hosted
  or shared server. GemDB Code then installs Python support into your account and connects, and
  never downloads, creates, starts, stops, or removes the database. See
  [Using a database someone else runs](docs/external-database.md) for what the administrator sets
  up.

### Uninstall GemDB Code

Removing the extension from VS Code does not remove the database or anything under `~/GemDB`, and
the database keeps running after VS Code closes. Uninstall in this order:

1. **Open the GemDB Code sidebar.** Click the **GemDB Code** icon in the Activity Bar, on the far
   left of VS Code.
2. **Stop the database.** If the top row of the sidebar says **Running**, click **Stop GemDB** (■)
   at the top of the sidebar. Wait until the row says **Stopped**. GemDB Code does not remove its
   files while the database is running.
3. **Remove the database engine and Python support.** In the sidebar's **⋯** menu, choose
   **Uninstall GemDB**. The **Remove GemDB?** dialog shows where your database is and offers:
   - **Keep my database** removes the engine, Python support, and the MCP server. Choose this option
     to leave your data in `~/GemDB/db`.
   - **Remove everything, including my data** also deletes the database. If you choose this option,
     it cannot be undone.
   - **Cancel** closes the dialog.
4. **Uninstall the extension.** Open the Extensions view, select **GemDB Code**, and click
   **Uninstall**. Then restart VS Code to finish removing it, as with any extension. After the
   restart, the **GemDB Code** icon is gone from the Activity Bar and `gemdb` is no longer on the
   PATH of VS Code's terminals.
5. **Delete `~/GemDB`** to remove what is left: the `gemdb` command, logs and bookkeeping files, the
   Brain Freeze demo and any commits you made in it, and your database if you kept it. The engine's
   files are read-only, so make them writable first: run `chmod -R u+w ~/GemDB`, then
   `rm -rf ~/GemDB`.

If you connected an AI agent outside VS Code, remove GemDB Code's entry from that client's
configuration too. For Claude Code, run `claude mcp remove gemdb --scope local` in the folder where
you connected it.

GemDB Code leaves the operating-system changes you approved during setup in place, because other
software may rely on them. To reverse them, delete GemDB Code's files, and then restart your
computer.

- On Linux:

  ```sh
  sudo rm -f /etc/sysctl.d/60-gemdb.conf /etc/systemd/logind.conf.d/gemdb.conf
  ```

- On macOS:

  ```sh
  sudo launchctl bootout system /Library/LaunchDaemons/com.gemdb.shared-memory.plist 2>/dev/null
  sudo rm -f /Library/LaunchDaemons/com.gemdb.shared-memory.plist
  ```

After the restart, shared memory (and on Linux, `RemoveIPC`) returns to the system default. Delete
only these files. Files with `gemstone` or `gemtalksystems` in their names belong to Jasper, and
while they are present, Jasper's settings stay in effect.

### Frequently asked questions

Short answers to questions people often ask when they are evaluating GemDB. Where an answer needs
more detail, it links to the part of this page that covers it.

#### What kind of database is GemDB?

GemDB is an object database. It stores your Python objects as they are: dictionaries, lists, and
instances of your own classes, with the references between them. There are no tables to design and
no SQL, and no object-relational mapper (ORM), mapping layer, or serialization step. Every commit
is an ACID transaction, and each session works in its own consistent view of the data. GemDB Code
runs one database on one computer.

If you know SQL databases, such as PostgreSQL or MySQL, think of the objects themselves as the
rows, and of a reference from one object to another as the relationship. There are no tables,
joins, or foreign keys to define.

If you know NoSQL databases, GemDB is not a document store such as MongoDB, because nothing is
converted to JSON or any other document format. Your objects keep their class and their identity.

To learn more, [Contact Sales](https://www.gemdb.com/contact).

#### How do you find data by something other than its key?

You can use a dictionary to associate a key with a value. You can also loop over a collection with a
standard `for` loop or a list comprehension, which is normal Python code.

In a SQL database, an index is a structure the database keeps for a column. When you filter on that
column, the database uses the index instead of reading every row. An object database has no
columns, so the same idea works differently: you can maintain an index yourself, and some object
databases let you declare one on a collection. To learn more,
[Contact Sales](https://www.gemdb.com/contact).

#### What happens when two sessions change the same data?

Each session works in its own consistent view, and your changes are private to it until you commit.
If two sessions change the same object, the first commit succeeds and the second raises
`gemdb.ConflictError`. The error message points you to `gemdb.abort()`, which discards your
changes. A session sees other sessions' commits after its own `refresh()`, `abort()`, or `commit()`.
For a way to retry a failed change, see
[Build an application on GemDB](#build-an-application-on-gemdb).

#### Are there performance numbers?

Not yet. GemDB is being built for correctness first, and it has not been tuned for performance. To
learn more, [Contact Sales](https://www.gemdb.com/contact).

#### How do I work with my data outside my application code?

You work with your data in Python. To start exploring, click **Open GemDB Shell** in the GemDB Code
sidebar, or use a GemDB Notebook. Both run Python inside the database, each in its own session. To
look at an object's attributes and items without code, use the **Persisted Objects** view under
**GemDB** and the Inspector. See [Persisted Objects](#persisted-objects) and
[Inspect an object](#inspect-an-object). If you connect an AI agent through the
[MCP server](#connect-an-ai-agent), you can ask it in plain language to read and change your data.
If your application uses a [namespace](#modules-and-namespaces), call
`gemdb.use_namespace("<app name>")` first, or you will not see its data. To learn
more, [Contact Sales](https://www.gemdb.com/contact).

#### How large can a database get?

The database GemDB Code installs is limited to 10 GB by the license that comes with it, and it
reserves all 10 GB on disk when it first starts. It needs at least 500 MB of free memory, and more
as your data and open notebooks grow. The operating system's shared-memory limit must be at least
1 GB, and the database allows 10 sessions at once. When your code stops using an object, the
database keeps it until a garbage collection removes it. If the database runs out of the space it
keeps free, it stops the sessions that are preventing it from freeing space after about three
minutes, and what they have not committed is lost. See
[Database space and garbage collection](#database-space-and-garbage-collection). This release is for
experimentation purposes, and future releases will support enterprise-ready application database
sizes. To learn more, [Contact Sales](https://www.gemdb.com/contact).

#### What commands does GemDB Code add?

GemDB Code includes commands to run useful functions in VS Code. The GemDB Code sidebar presents
most of these, either as a button along its top or in its **⋯** menu. To run a command, either use
the Command Palette (Ctrl+Shift+P, or Cmd+Shift+P on macOS) or run it from the sidebar. In the
Command Palette, type `GemDB` to list the commands. **GemDB: Run Python File in GemDB** and **GemDB:
Debug Python File in GemDB** appear only when a Python file is open, and **GemDB: Keep the Database
Running After Logout** appears only on Linux. The table below lists functionality available either as
commands or in the sidebar.

| Command Palette                                   | Sidebar                                                                                   | What it does                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **GemDB: Start GemDB**                            | ▷ button, or click the **Stopped** row                                                    | Starts the database                                                                                                           |
| **GemDB: Stop GemDB**                             | ■ button                                                                                  | Stops the database (same as clicking **GemDB** in the status bar)                                                             |
| **GemDB: Open GemDB Shell**                       | `>_` button, or click the **Running** row                                                 | Opens a Python shell inside the database                                                                                      |
| **GemDB: New GemDB Notebook**                     | Notebook icon button                                                                      | Opens a notebook with a starter cell                                                                                          |
| **GemDB: Refresh Status**                         | ↻ button                                                                                  | Re-reads the state shown in the sidebar                                                                                       |
| **GemDB: Connect an AI Agent to GemDB**           | **⋯** menu, or click the **AI agent access** row                                          | Turns on the MCP server and connects Claude Code, or gives you another client's configuration                                 |
| **GemDB: Show Log**                               | **⋯** menu                                                                                | Opens GemDB Code's log                                                                                                        |
| **GemDB: Reinstall the Python Execution Engine**  | **⋯** menu, or click the **Python** row when an update is available or the install failed | Reinstalls Python support into your database                                                                                  |
| **GemDB: Restart the MCP Server**                 | **⋯** menu, while the database is running                                                 | Restarts the MCP server and releases agent sessions                                                                           |
| **GemDB: Collect Garbage Now**                    | **⋯** menu, or click the **Space** row                                                    | Collects the database's garbage immediately                                                                                   |
| **GemDB: Stop a Database Session…**               | **⋯** menu                                                                                | Lists the sessions on the database and stops the one you pick; anything it had not committed is lost                          |
| **GemDB: Show Database Sessions**                 | **⋯** menu while the database is running, or click the **Sessions** row                   | Opens a tab listing every session on the database, with **Stop…** on each row; it reads when it opens or on **Refresh**       |
| **GemDB: Install Brain Freeze Demo**              | **⋯** menu                                                                                | Clones the demo application into `~/GemDB/brain-freeze` and opens it                                                          |
| **GemDB: Uninstall GemDB**                        | **⋯** menu                                                                                | Removes the engine, its Python support, and the MCP server, and offers the option to remove your database                     |
| **GemDB: Set Up GemDB**                           | **Set Up GemDB** button, before setup has finished                                        | Runs or resumes setup                                                                                                         |
| **GemDB: Configure Shared Memory**                | Click the **Shared memory** row when it needs configuring                                 | Raises the shared-memory limit (prompts you for your password in a terminal)                                                  |
| **GemDB: Keep the Database Running After Logout** | Click the **Survives logout** row, shown on Linux when `RemoveIPC=no` is not set          | Sets `RemoveIPC=no` so the database keeps running after you log out (prompts you for your password in a terminal); Linux only |
| **GemDB: Toggle Read-Only Access for AI Agents**  | Click the **Agent write access** row, shown when the MCP server is on                     | Switches whether agents can commit, and restarts the MCP server                                                               |
| **GemDB: Run Python File in GemDB**               | None; use the Run button's menu at the top right of a Python file                         | Runs the current `.py` file in a terminal; listed only when a Python file is open                                             |
| **GemDB: Debug Python File in GemDB**             | None; use the Run button's menu at the top right of a Python file                         | Runs the current `.py` file so that `breakpoint()` opens the debugger; listed only when a Python file is open                 |
| **GemDB: Clear Notebook Variables**               | None                                                                                      | Clears the active notebook's variables                                                                                        |
| **GemDB: Refresh Notebook View**                  | ↻ button in a GemDB Notebook's toolbar                                                    | Lets the active notebook see what other sessions have committed: runs `gemdb.refresh()` in its session                        |
| **GemDB: Open Today's Statistics**                | Click the **Statistics** row                                                              | Opens the newest statistics file in GemDB Stats                                                                               |
| **GemDB: Open Statistics File…**                  | None                                                                                      | Opens a statistics file you choose in GemDB Stats                                                                             |
| Not in the Command Palette                        | Right-click an `.out` or `.out.gz` file in the Explorer: **GemDB: Open in GemDB Stats**   | Opens that file in GemDB Stats                                                                                                |
| **GemDB: Copy Telemetry ID**                      | None                                                                                      | Copies the ID that identifies your usage data to the clipboard, so you can ask for that data to be found or deleted           |

#### How is GemDB Code different from GemStone/S and Jasper?

GemDB Code is deliberately small. It manages the database instance that comes with it for
demonstration purposes.

If you want to manage a GemStone/S server running your GemStone/S database, use
[Jasper: A GemStone Smalltalk IDE](https://marketplace.visualstudio.com/items?itemName=GemTalkSystems.gemstone-ide).
This full-featured extension exposes the full control surface, including a version picker, a
database list, a login manager, and a process view. GemDB Code and Jasper can be installed side by
side. GemDB Code keeps its files under `~/GemDB` and names its processes distinctly, so the
databases remain separately maintained and controlled.

### Privacy

GemDB Code sends usage events that carry no content from your work. The events include a
pseudonymous VS Code machine ID and a coarse location, and VS Code's `telemetry.telemetryLevel`
setting controls them. See [USAGE_DATA.md](USAGE_DATA.md) for exactly what is and is not collected.

### License

MIT. See [LICENSE](LICENSE). GemDB Code reuses code from Jasper and bundles Grail and GemTalk's MCP
server, all from GemTalk Systems, plus the koffi library. See [NOTICE](NOTICE) for details. GemDB
Code downloads the database engine during setup, and the engine has its own license terms.

To build GemDB Code from source, see [CONTRIBUTING.md](CONTRIBUTING.md).

This README ends with a tracking pixel. [Read what it does and what it collects](USAGE_DATA.md#tracking-pixel-in-the-readme).

<img referrerpolicy="no-referrer-when-downgrade" src="https://static.scarf.sh/a.png?x-pxid=66a85084-141a-4772-80ed-69d29c88f7ad" />
