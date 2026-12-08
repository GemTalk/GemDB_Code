import * as vscode from 'vscode';
import {
  ensureMcpRunning,
  ensureRunning,
  install,
  isInstalled,
  prepare,
  reinstallGrail,
  resumeRunning,
  start,
  stop,
  uninstall,
} from './lifecycle';
import { autoStartSuppressed, initAutoStart, suppressAutoStart } from './autoStart';
import {
  MARKER_REASON,
  initUnattendedSetupMarker,
  readUnattendedSetupMarker,
  writeUnattendedSetupMarker,
} from './unattendedSetupMarker';
import { isExternalDatabase, mcpEnabled, mcpReadOnly } from './config';
import { cliDirPath, ensureCliCurrent, putCliOnPath } from './cli';
import { onDidAttemptGrailInstall } from './grail';
import { withSetupLock } from './lock';
import { disposeLog, log, showLog } from './log';
import {
  GemDbNotebookController,
  newNotebook,
  notebookOwner,
  notebookOwnerForUri,
  refreshActiveNotebookView,
  resetActiveNotebook,
} from './notebook';
import { collectGarbageCommand, startMaintenance, stopSessionCommand } from './maintenance';
import { isMcpRunning, startMcpServer, stopMcpServer } from './mcp';
import { registerBreakpointDebugger } from './debugger';
import { registerVariableCommands } from './variableCommands';
import { registerSavedObjects } from './savedObjects';
import { InspectorPanel, registerInspector } from './inspector';
import { onSavedStacksChanged } from './savedStacks';
import { cloneBrainFreeze, initPendingReadme, showPromisedReadme } from './demo';
import { confirmMcpEnabled, registerMcpProvider, registerWithClient } from './mcpRegistration';
import {
  configureRemoveIpc,
  configureSharedMemory,
  ensureOsConfigured,
  isSharedMemoryConfigured,
  osConfigAllowsStart,
} from './osConfig';
import { databaseOnNfs } from './database';
import { diskSnapshot } from './paths';
import { isSupportedPlatform, setContext, setupFootprint } from './platform';
import { isRunning, isRunningAsync } from './processes';
import { renameOwner } from './pythonQueries';
import { debugFile } from './debugFile';
import { openRepl, runFile } from './repl';
import { closeSessionFor, logoutAll, setInputHandler } from './session';
import { GemDbStatusBar } from './statusBar';
import { refreshSessions, showSessions, vscodeSessionsWorld } from './sessionsView';
import { registerStatistics } from './statistics';
import { openTodaysStatistics, startPruningStatistics } from './statmonitor';
import { registerPackages } from './packagesView';
import { StatusViewProvider, onRunningChange } from './statusView';
import {
  SETUP_OUTCOME,
  SKIP_REASON,
  Stopwatch,
  TRIGGER,
  initTelemetry,
  registerCopyTelemetryIdCommand,
  reportActivation,
  reportUnattendedSetupSkipped,
} from './telemetry';

/**
 * The settings that choose which database GemDB logs in to, so changing one
 * leaves every session on the old database. `passwordFile` is not one of
 * them: it is read again at every login, so a new file changes the next
 * login and leaves the sessions already open alone.
 */
const EXTERNAL_DATABASE_SETTINGS = ['gemstone', 'globalDirectory', 'stone', 'netldi', 'user'].map(
  (key) => `gemdb.externalDatabase.${key}`,
);

export function activate(context: vscode.ExtensionContext): void {
  const stopwatch = Stopwatch.start();
  initTelemetry(context, isInstalled());
  registerCopyTelemetryIdCommand(context);

  const extensionPath = context.extensionPath;
  log(`GemDB ${context.extension.packageJSON.version as string} activated`);

  initAutoStart(context.globalStorageUri.fsPath);
  initUnattendedSetupMarker(context.globalStorageUri.fsPath);

  // Installing the demo opens its folder, which is a restarted extension host
  // or a new window — either way this activation, not the one that ran the
  // command, is the one that can show its README. Before the platform gate:
  // the demo is worth reading on a machine that cannot run it.
  initPendingReadme(context.globalStorageUri.fsPath);
  void showPromisedReadme();

  // The walkthrough chooses its setup and stopping steps on this key, and it
  // can open before the sidebar has ever rendered — which is the only other
  // place the key is set. Unset reads as false, so without this an external
  // database would be walked through downloading an engine it never fetches.
  setContext('gemdb.externalDatabase', isExternalDatabase());

  const statusBar = new GemDbStatusBar();
  // Persisted Objects reads gemdb.root only while the database runs, so it reads again when
  // the status panel sees the database start or stop; it is registered below. So does an open
  // Sessions tab.
  const savedObjectsView: { refresh?: () => void } = {};
  // Packages reads what is deployed only while the database runs, likewise.
  const packagesView: { refresh?: () => void } = {};
  const runningChanged = onRunningChange(() => {
    savedObjectsView.refresh?.();
    packagesView.refresh?.();
    refreshSessions();
  });
  const status = new StatusViewProvider(extensionPath, (state) => {
    statusBar.refresh();
    runningChanged(state);
  });
  context.subscriptions.push(
    statusBar,
    vscode.window.registerTreeDataProvider('gemdbStatus', status),
    // The panel's Restore row comes and goes with the saved stacks.
    onSavedStacksChanged(() => status.refresh()),
    new vscode.Disposable(() => disposeLog()),
  );

  // The notebook kernel is registered even on an unsupported platform so the
  // kernel picker explains itself, rather than silently offering nothing.
  // Persisted Objects shows what gemdb.root holds and each notebook's pending
  // changes, so it re-reads after every cell: a cell is where commits happen.
  const savedObjects = registerSavedObjects(context);
  savedObjectsView.refresh = () => savedObjects.refresh();
  // Packages shows what Python is deployed and how each module stands against its file.
  const packages = registerPackages(context);
  packagesView.refresh = () => packages.refresh();
  // The Inspector opens from a Variables row or a Persisted Objects row.
  context.subscriptions.push(registerInspector(extensionPath, savedObjects));
  // After a cell both re-read: a cell is where commits, and imports, happen.
  const notebooks = new GemDbNotebookController(extensionPath, () => {
    savedObjects.refresh();
    packages.refresh();
  });
  context.subscriptions.push(notebooks);

  // The MCP server is offered to this editor for free: VS Code has an API for
  // it, so an agent running here finds GemDB without the user configuring
  // anything. Registered before the platform gate for the same reason the
  // kernel is — the definition is inert until the editor asks to start it, and
  // the resolve hook is where an unsupported platform gets its answer.
  context.subscriptions.push(
    registerMcpProvider(extensionPath, () => ensureMcpRunning(extensionPath)),
  );

  // GemDB Stats charts a statmon file in an editor tab. Before the platform
  // gate: it reads a file and needs no database, so it works on a machine
  // that cannot host one.
  context.subscriptions.push(registerStatistics(context.extensionUri));

  // A closed notebook gives its session back. Sessions are scarce — the
  // database allows ten at once, and its own gems spend some of that — so a
  // window that opened and closed notebooks all morning must not still be
  // holding their sessions. Uncommitted work in that notebook is discarded,
  // which is what closing it already meant: its variables were going away with
  // the session either way.
  context.subscriptions.push(
    vscode.workspace.onDidCloseNotebookDocument((notebook) => {
      closeSessionFor(notebookOwner(notebook).key);
    }),
  );

  // A renamed notebook keeps its session and its variables. Both are keyed by
  // the notebook's URI, so without this a rename would strand the old session
  // — still logged in, spending one of ten, owned by a URI nothing will ask
  // for again — and hand the notebook an empty namespace, which reads as "my
  // variables disappeared". It also re-publishes the session's name, because a
  // stale one points an administrator at a file that is not there.
  //
  // Only explicit renames arrive here: this is `onDidRenameFiles`, which VS
  // Code raises for a rename it performed (the explorer, a refactor). Saving
  // under a new name is a different act — it makes a second document — and is
  // correctly left to log in a session of its own.
  context.subscriptions.push(
    vscode.workspace.onDidRenameFiles((event) => {
      for (const { oldUri, newUri } of event.files) {
        if (!newUri.path.endsWith('.ipynb')) continue;
        renameOwner(oldUri.toString(), notebookOwnerForUri(newUri));
        // The Inspectors open on it read in its session, which now answers to the new address.
        InspectorPanel.retarget(oldUri.toString(), notebookOwnerForUri(newUri).key);
      }
    }),
  );

  // Python's input() in a notebook cell becomes an input box — the same move
  // Jupyter makes for stdin requests. Escape cancels the read, and the cell's
  // interrupt button closes the box; either way input() raises
  // KeyboardInterrupt in the cell, which is what a cancelled read means.
  setInputHandler(async (request) => {
    const cancel = new vscode.CancellationTokenSource();
    request.onCancel(() => cancel.cancel());
    try {
      const line = await vscode.window.showInputBox(
        {
          title: 'Python is waiting for input()',
          prompt: request.prompt || undefined,
          ignoreFocusOut: true,
        },
        cancel.token,
      );
      return line === undefined ? { interrupt: true } : { line };
    } finally {
      cancel.dispose();
    }
  });

  // Python's breakpoint() in a notebook cell opens VS Code's debugger on the
  // paused cell — no Debug command, no launch configuration: the user just
  // runs the code. Continue resumes the cell; Stop ends it.
  context.subscriptions.push(registerBreakpointDebugger());
  context.subscriptions.push(registerVariableCommands());

  // Every command that changes state refreshes the view afterwards, so the
  // status readout can never disagree with what just happened.
  const refreshing = (run: () => Promise<void> | void) => async (): Promise<void> => {
    await run();
    status.refresh();
  };

  // The database can be started and stopped from outside this window — by
  // another window, or by hand in a terminal — so re-read the truth whenever
  // this window is brought back to the front.
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) status.refresh();
    }),
  );

  // Installing Python support mostly happens on the way to running something
  // — a notebook's first cell, the GemDB Shell — not from a command wrapped
  // in `refreshing`, so the outcome refreshes the view itself. A failure left
  // unshown here reads as a fresh install once its notification is gone.
  context.subscriptions.push(onDidAttemptGrailInstall(() => status.refresh()));

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'gemdb.install',
      refreshing(() => install(extensionPath)),
    ),
    vscode.commands.registerCommand(
      'gemdb.start',
      refreshing(() => start(extensionPath)),
    ),
    vscode.commands.registerCommand(
      'gemdb.stop',
      // Pressing Stop, or clicking the status bar, is the one signal that the
      // user wants the database left alone. `stop` itself stays free of this:
      // it is also the programmatic path, and a shutdown GemDB performs on its
      // own behalf is not an instruction from anybody.
      refreshing(async () => {
        suppressAutoStart();
        await stop();
      }),
    ),
    vscode.commands.registerCommand('gemdb.refresh', () => status.refresh()),
    vscode.commands.registerCommand(
      'gemdb.reinstallPython',
      refreshing(() => reinstallGrail(extensionPath)),
    ),
    vscode.commands.registerCommand(
      'gemdb.uninstall',
      refreshing(async () => {
        // Every session, not just this window's own: uninstalling deletes the
        // database each notebook is connected to.
        logoutAll();
        // Overwritten, never deleted: deleting it would restart the automatic
        // download on the next window, which is exactly what removing GemDB
        // asked not to happen.
        if (await uninstall()) writeUnattendedSetupMarker('uninstalled');
      }),
    ),
    vscode.commands.registerCommand('gemdb.openRepl', () => openRepl(extensionPath)),
    vscode.commands.registerCommand('gemdb.runFile', (uri?: vscode.Uri) =>
      runFile(extensionPath, uri),
    ),
    vscode.commands.registerCommand('gemdb.debugFile', (uri?: vscode.Uri) =>
      debugFile(extensionPath, uri, () => savedObjects.refresh()),
    ),
    vscode.commands.registerCommand('gemdb.newNotebook', () => newNotebook()),
    vscode.commands.registerCommand('gemdb.resetNotebook', () => resetActiveNotebook()),
    vscode.commands.registerCommand('gemdb.refreshNotebookView', () => refreshActiveNotebookView()),
    vscode.commands.registerCommand('gemdb.registerMcpClient', async () => {
      // `registerWithClient` asks first when the server is switched off, which
      // is the default — so the order here matters: consent, then start the
      // database, then hand over the address. Starting first would bring a
      // database up for someone who is about to decline.
      //
      // Starting before handing the address over rather than after, because a
      // user who has just been given a URL will paste it into a client within
      // the minute, and a client's first connection failing is the worst
      // possible first impression of a server that only needed starting.
      if (await confirmMcpEnabled()) {
        await ensureMcpRunning(extensionPath);
        await registerWithClient();
      }
      status.refresh();
    }),
    vscode.commands.registerCommand(
      'gemdb.restartMcpServer',
      // The port and read-only settings are baked into the router when it is
      // forked — it keeps no committed configuration — so changing either
      // takes a restart. This is that, rather than asking the user to stop and
      // start the whole database.
      refreshing(async () => {
        await stopMcpServer();
        await startMcpServer();
      }),
    ),
    vscode.commands.registerCommand(
      'gemdb.toggleMcpReadOnly',
      // A switch rather than a second way to edit a setting: it writes
      // `gemdb.mcp.readOnly` at the global scope, and the configuration
      // listener below is what restarts the router. Flipping it in the
      // Settings UI therefore does exactly the same thing, which is the point
      // — there is one mechanism and two ways to reach it.
      async () => {
        const next = !mcpReadOnly();
        await vscode.workspace
          .getConfiguration('gemdb')
          .update('mcp.readOnly', next, vscode.ConfigurationTarget.Global);
      },
    ),
    // Not wrapped in `refreshing`: installing the demo changes nothing the
    // status view shows, and does not need a database at all.
    vscode.commands.registerCommand('gemdb.cloneBrainFreeze', () => cloneBrainFreeze()),
    vscode.commands.registerCommand('gemdb.showLog', () => showLog()),
    vscode.commands.registerCommand(
      'gemdb.configureSharedMemory',
      refreshing(() => configureSharedMemory(extensionPath)),
    ),
    vscode.commands.registerCommand(
      'gemdb.configureRemoveIpc',
      refreshing(() => configureRemoveIpc(extensionPath)),
    ),
  );

  // Space, garbage and idle sessions. The commands are registered on every
  // platform, like the rest; the timer starts only past the platform gate.
  const maintenanceHooks = {
    changed: () => status.refresh(),
    committedOrAborted: () => savedObjects.refresh(),
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('gemdb.collectGarbage', () =>
      collectGarbageCommand(maintenanceHooks),
    ),
    vscode.commands.registerCommand('gemdb.stopSession', () =>
      stopSessionCommand(maintenanceHooks),
    ),
    vscode.commands.registerCommand('gemdb.showSessions', () =>
      showSessions(vscodeSessionsWorld(maintenanceHooks)),
    ),
    vscode.commands.registerCommand('gemdb.openTodaysStatistics', () => openTodaysStatistics()),
  );

  // A change of root path or engine version invalidates everything the view
  // shows, and the session is bound to the old database.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration('gemdb.rootPath') ||
        event.affectsConfiguration('gemdb.engineVersion')
      ) {
        // The MCP payload is staged under the root path and the router GemDB
        // forked is recorded there, so a new root path means GemDB no longer
        // knows about the router still holding the old port. Say so rather
        // than leaving an orphan nothing will report.
        log('The root path changed. An MCP server started under the old one is no longer tracked.');
        // Every notebook's session is bound to the old database too.
        logoutAll();
        // And the `gemdb` on the PATH of new terminals is the old root's.
        if (isSupportedPlatform()) putCliOnPath(context.environmentVariableCollection);
        status.refresh();
      }

      if (event.affectsConfiguration('gemdb.externalDatabase')) {
        setContext('gemdb.externalDatabase', isExternalDatabase());
        if (EXTERNAL_DATABASE_SETTINGS.some((key) => event.affectsConfiguration(key))) {
          log('The database setting changed. Logging out of the previous database.');
          // Every notebook's session is bound to the previous database.
          logoutAll();
          // The router's record lives under the root path, which has not
          // moved, so it is still read; stopping it by session would send
          // that database's session id to this one.
          void stopMcpServer({ bySession: false }).then(() => status.refresh());
        }
        // `bin/gemdb` is the same path with the previous settings, and the
        // password, written into it, so a new terminal's `gemdb` would still
        // reach the old database. The password file is why this is outside
        // the check above: a new one changes no session, but it changes this.
        if (isSupportedPlatform() && isInstalled()) ensureCliCurrent(extensionPath);
        status.refresh();
      }

      // They reach the stone only when it next starts, which the row says.
      if (event.affectsConfiguration('gemdb.statistics')) status.refresh();

      // The GemDB Shell reads the idle-abort setting from its wrapper's
      // environment, so a new value needs a new wrapper.
      if (
        event.affectsConfiguration('gemdb.maintenance.abortIdleSessionsAfterMinutes') &&
        isSupportedPlatform() &&
        isInstalled()
      ) {
        ensureCliCurrent(extensionPath);
      }

      // Read-only is decided when the router is forked and serialized into the
      // gem's fork string — the router keeps no committed configuration — so
      // the setting means nothing until one restarts. Doing it here rather
      // than leaving it to the next "Start GemDB" is what makes the toggle a
      // switch: flip it, and the server you are connected to changes.
      //
      // Restarting drops the worker gems of any client currently connected.
      // That is the honest behaviour and the reason it is not softened with a
      // prompt: a router still serving under the old setting is precisely what
      // the user just said they did not want, and a client reconnects.
      if (event.affectsConfiguration('gemdb.mcp.readOnly')) {
        void (async () => {
          if (!mcpEnabled() || !(await isMcpRunning())) {
            status.refresh();
            return;
          }
          log(
            mcpReadOnly()
              ? 'Read-only access is on; restarting the MCP server so agent sessions cannot commit.'
              : 'Read-only access is off; restarting the MCP server so agents can commit again.',
          );
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Restarting the MCP server' },
            async () => {
              await stopMcpServer();
              await startMcpServer();
            },
          );
          status.refresh();
        })();
      }
    }),
  );

  if (!isSupportedPlatform()) {
    setContext('gemdb.state', 'unsupportedPlatform');
    log(
      `GemDB does not support ${process.platform}/${process.arch} yet — ` +
        'macOS on Apple Silicon only.',
    );
    reportActivation(stopwatch.elapsedMs(), 'unsupportedPlatform');
    return;
  }

  // `which gemdb` should answer in a terminal opened here. After the platform
  // gate: on a platform GemDB cannot run, there will never be a command to
  // find, and pointing the PATH at a directory that stays empty explains
  // nothing.
  // Named with the real directory, not `~/GemDB/bin`: the root path is a
  // setting, and this string is what the terminal shows to explain itself.
  context.environmentVariableCollection.description = `Adds the \`gemdb\` command (${cliDirPath()}) to the PATH.`;
  putCliOnPath(context.environmentVariableCollection);

  context.subscriptions.push(startMaintenance(maintenanceHooks));
  context.subscriptions.push(startPruningStatistics());

  status.refresh();
  // Reported off the synchronous activation path: `isRunningAsync()` spawns
  // `gslist`, and the state it reports is not worth stalling every window's
  // activation for. `activationMs` is still captured synchronously above, so
  // it keeps measuring activation itself rather than this report's own cost.
  const activationMs = stopwatch.elapsedMs();
  void (async () => {
    const state = isInstalled()
      ? (await isRunningAsync())
        ? 'running'
        : 'stopped'
      : 'notInstalled';
    reportActivation(activationMs, state);
  })();

  void prepareOnFirstRun(extensionPath, () => status.refresh()).then(() =>
    autoStart(extensionPath, () => status.refresh()),
  );
}

/**
 * Get the machine ready the first time the extension activates, without asking.
 *
 * An installed GemDB with no database is inert — unlike a linter, which
 * sensibly waits for a file to open, there is nothing this extension can do
 * until the engine is on disk. So the download starts on its own.
 *
 * Alongside the download it asks permission for the one thing that reaches
 * outside the root path — raising shared memory — so that everything afterwards
 * just works. Starting the database is not done here either; `autoStart` does
 * it once this settles, so that a failure to prepare and a decision not to run
 * stay separate questions.
 *
 * Three guards keep the automatic part from being presumptuous:
 *
 *   Once per machine — the unattended setup marker says so; see its doc
 *   comment in `unattendedSetupMarker.ts`, which also says why it lives
 *   outside Settings Sync.
 *
 *   A cancel is final. Pressing Cancel records the decision and the welcome
 *   view takes over; nothing re-prompts on the next window. The partial
 *   download is kept, so choosing to continue later costs only what is left.
 *
 *   One window at a time, enforced by a lock file, since activation happens in
 *   every open window and two downloads would otherwise corrupt one file.
 */
async function prepareOnFirstRun(extensionPath: string, refresh: () => void): Promise<void> {
  // No `unattendedSetupSkipped` event here, on purpose: every installed machine
  // takes this return on every activation, so it would double event volume and
  // bury the rare skip reasons. `activated{state}` already records it.
  if (isInstalled()) return;

  // A remote or web window shares the marketplace install but not the machine
  // GemDB would be setting up. Only a local desktop window should act.
  if (vscode.env.remoteName !== undefined || vscode.env.uiKind !== vscode.UIKind.Desktop) {
    reportUnattendedSetupSkipped(SKIP_REASON.remoteWindow);
    return;
  }

  const marker = readUnattendedSetupMarker();
  if (marker !== 'none') {
    reportUnattendedSetupSkipped(MARKER_REASON[marker], diskSnapshot());
    return;
  }

  const outcome = await withSetupLock(async () => {
    // Re-check inside the lock: another window may have finished the whole
    // thing while this one was waiting to acquire it. Recorded like any first
    // run that completed.
    if (isInstalled()) {
      writeUnattendedSetupMarker(SETUP_OUTCOME.completed);
      return {
        files: SETUP_OUTCOME.completed,
        configured: await isSharedMemoryConfigured(),
        ranSetup: false,
      };
    }
    const { download, disk } = setupFootprint();
    log(
      `First run: preparing GemDB. This downloads about ${download} and uses about ${disk} of disk.`,
    );

    // The download and the permission prompt run side by side, deliberately.
    //
    // The small reason is wall clock: the download is a minute or two, and
    // answering a password prompt is dead time bolted onto either end of it.
    //
    // The larger reason is attention. Asked *after* the download, the prompt
    // arrives two minutes after the user last thought about GemDB — by which
    // point they have very likely moved on, and it sits unanswered until they
    // wander back to a half-finished setup. Asked at the start, it catches them
    // while they are still watching the thing they just installed. Their
    // reaction time is the resource being spent here, and it is cheapest at the
    // beginning.
    //
    // The two touch nothing in common — one writes into the root path, the
    // other runs a script under sudo — so there is no ordering between them to
    // get wrong. Neither rejects: both report failure by returning.
    //
    // The files outcome goes into the marker however it ended — either way
    // this machine has been offered setup, and a cancel is a decision to be
    // respected — so a later skip can say which it was. It is written the
    // moment that step ends, not once both have: the permission step can wait
    // on a sudo terminal indefinitely, and a cancelled or failed download has
    // already offered Resume by then. An explicit setup the user completes
    // meanwhile — Resume, Start, a cell — must find the marker, or `runSetup`
    // skips its `completed` write and a write here afterwards would put
    // `cancelled` or `failed` back over a finished install (#53).
    const files = prepare(extensionPath).then((outcome) => {
      writeUnattendedSetupMarker(outcome);
      return outcome;
    });
    //
    // An external database's machine is configured by whoever runs it, so, as
    // in `ensureRunning`, GemDB neither checks shared memory nor asks. Nor on
    // NFS: setup refuses there before downloading anything (#69), and a sudo
    // prompt beside that refusal asks for a change nothing can use until the
    // user has picked another root path.
    const os = isExternalDatabase()
      ? Promise.resolve(true)
      : databaseOnNfs()
        ? Promise.resolve(false)
        : ensureOsConfigured(extensionPath, TRIGGER.firstRun).then(
            osConfigAllowsStart,
            () => false,
          );
    const [filesOutcome, configured] = await Promise.all([files, os]);
    return { files: filesOutcome, configured, ranSetup: true };
  });
  if (outcome === undefined) {
    reportUnattendedSetupSkipped(SKIP_REASON.lockHeld);
    return; // another window is doing it
  }
  if (!outcome.ranSetup) reportUnattendedSetupSkipped(SKIP_REASON.installedByOtherWindow);

  refresh();
  if (outcome.files !== SETUP_OUTCOME.completed) return;

  // Declining the permission is not a failure. The setting persists once made,
  // so it is normally asked once per machine and never again; if it is declined
  // or cannot be done, the panel keeps showing what is missing and
  // `ensureRunning` asks again when it genuinely blocks work. What we never do
  // is re-prompt on every activation, which would nag anyone who said no or
  // cannot say yes.
  void vscode.window
    .showInformationMessage(
      outcome.configured
        ? 'GemDB is ready. The database starts by itself the first time you run Python.'
        : 'GemDB is set up, but still needs a shared-memory change before the database can run. ' +
            'It will ask again when you run Python.',
      'Open GemDB Shell',
      'New Notebook',
    )
    .then((choice) => {
      if (choice === 'Open GemDB Shell') void vscode.commands.executeCommand('gemdb.openRepl');
      else if (choice === 'New Notebook') void vscode.commands.executeCommand('gemdb.newNotebook');
    });
}

export function deactivate(): void {
  logoutAll();
}

/**
 * Start the database on activation, so the first notebook cell just runs.
 *
 * This is the friction the first run is really made of: setup finishes, and the
 * user's next action still has to wait for a database to come up. Starting here
 * spends that wait while they are still reading the "ready" notification.
 *
 * Three things keep it from being presumptuous, and all three matter:
 *
 *   A user who stopped the database is obeyed. `autoStartSuppressed` is the
 *   record of that, cleared the moment they ask for a database again.
 *
 *   It never prompts. If shared memory has not been raised, starting would put
 *   a sudo dialog in front of someone who only opened an editor — so this
 *   checks first and leaves it to `ensureRunning` at first use, which is where
 *   a prompt has a visible cause.
 *
 *   One window at a time. Activation runs in every window, and two concurrent
 *   `startstone` calls race; the setup lock already serialises exactly this.
 */
async function autoStart(extensionPath: string, refresh: () => void): Promise<void> {
  if (!isSupportedPlatform() || !isInstalled()) return;
  if (autoStartSuppressed()) return;
  if (isRunning()) {
    // Up already — an external database always is — but the MCP server it had
    // may not be, and Grail may never have been filed in if something other
    // than GemDB Code started it. Under the lock, so two windows' auto-starts
    // do not both fork one or file Grail in twice. Only auto-starts: a cell,
    // Start or the MCP hook in another window does not take this lock.
    await withSetupLock(() => resumeRunning(extensionPath));
    refresh();
    return;
  }
  if (!(await isSharedMemoryConfigured())) return;

  await withSetupLock(async () => {
    // Something else may have started it while this waited for the lock, and
    // that something is usually the `gemdb` command, which files nothing in.
    if (isRunning()) {
      await resumeRunning(extensionPath);
      return;
    }
    log('Starting the database, so it is ready when you are.');
    await ensureRunning(extensionPath, TRIGGER.autoStart);
  });
  refresh();
}
