/**
 * Just enough of the editor API to unit-test the parts of GemDB that only
 * touch it to read a setting — plus, since `activate()` is now under test too,
 * the handful of surfaces it reaches at activation time: registering
 * commands, a status bar item, a tree view, and the three `workspace.on*`
 * listeners it wires up. Anything else stays deliberately absent: a test that
 * needs more than this is a test that should be exercising something else.
 *
 * `env.createTelemetryLogger` is the one deliberate exception to "just enough
 * to read a setting". It is real VS Code plumbing, and what records every
 * event: the stand-in `TelemetryReporter` at the repo root's
 * `__mocks__/@vscode/extension-telemetry.ts` calls straight through to it,
 * since the real package cannot load outside an extension host (see that
 * file). So a test exercises the real `telemetry.ts` — real `send`, real
 * `baseProperties` merging, real event names — and only the third-party
 * reporter between it and this logger is faked. The failure mode it guards
 * against is silent data loss (an event nobody notices never arrived), not a
 * broken feature, which is worth the departure from the rest of this file.
 */

const settings = new Map<string, unknown>();

/** Lines written to the output channel, for a test that wants to assert on them. */
export const __log: string[] = [];

/** Every event the fake telemetry logger has seen, in order. */
export interface FakeTelemetryEvent {
  name: string;
  properties: Record<string, unknown>;
  measurements: Record<string, number> | undefined;
}
export const __telemetry: FakeTelemetryEvent[] = [];

/** Set a setting for the duration of a test, e.g. `gemdb.rootPath`. */
export function __setSetting(key: string, value: unknown): void {
  settings.set(key, value);
}

type ConfigurationListener = (event: { affectsConfiguration(section: string): boolean }) => void;
const __configurationListeners: ConfigurationListener[] = [];

/**
 * Change a setting and tell whoever is listening, as VS Code does: a section
 * is affected when it is the key or any prefix of it.
 */
export function __changeSetting(key: string, value: unknown): void {
  settings.set(key, value);
  const event = {
    affectsConfiguration: (section: string) => key === section || key.startsWith(`${section}.`),
  };
  for (const listener of [...__configurationListeners]) listener(event);
}

export function __resetSettings(): void {
  settings.clear();
  __configurationListeners.length = 0;
  __log.length = 0;
  __controllers.length = 0;
  __commands.clear();
  __customEditors.clear();
  __telemetry.length = 0;
}

/** Command ids registered so far, so a test can assert on them or invoke one. */
export const __commands = new Map<string, (...args: unknown[]) => unknown>();

export class RelativePattern {
  constructor(
    readonly base: string,
    readonly pattern: string,
  ) {}
}

export class Disposable {
  constructor(private readonly callOnDispose: () => void) {}
  static from(...disposables: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => disposables.forEach((d) => d.dispose()));
  }
  dispose(): void {
    this.callOnDispose();
  }
}

export interface FakeStatusBarItem {
  text: string;
  tooltip: unknown;
  command: string | undefined;
  name: string | undefined;
  show(): void;
  hide(): void;
  dispose(): void;
}

export const StatusBarAlignment = { Left: 1, Right: 2 } as const;

export const UIKind = { Desktop: 1, Web: 2 } as const;

export const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;

/**
 * A fake `env.createTelemetryLogger`, standing in for VS Code's own.
 *
 * `isUsageEnabled: false` is insurance, and measured: no suite runs the real
 * package today, but if one ever did, `@vscode/extension-telemetry` only
 * instantiates its App Insights sender when the logger reports enabled,
 * while `logUsage` records every event regardless — so this
 * sees every event with its real properties and makes no network call.
 *
 * Replicates VS Code's own merge quirk: when `data.properties` is falsy, its
 * real `TelemetryLogger` mixes `common.*` properties into the top level of
 * `data` instead of into `data.properties` — which is silently dropped by any
 * reader that looks only at `data.properties`. Modelled here with one fake
 * common property, so a call that forgets to pass a properties object (see
 * `telemetry.ts`'s own warning against ever doing that) is regression-tested
 * rather than only commented on.
 *
 * Given a real sender — one with `sendEventData` — it hands every event to
 * it the way VS Code does: the name prefixed with the extension id, and the
 * common properties mixed in by the same rule, plus any
 * `additionalCommonProperties` that logger was created with. Only that
 * logger gets those, as in VS Code, so a sink that needs a property only
 * another logger adds is caught. Common properties win over the event's own
 * when a key collides, as VS Code's `mixin` does. Those events never reach
 * `__telemetry`, which stays the record of what the `TelemetryReporter` mock
 * (which passes no sender) sent, so a second sink is tested through the
 * sender's own effects without doubling every event recorded there.
 */
const FAKE_COMMON_PROPERTIES: Record<string, string> = { 'common.fake': 'yes' };

/** What VS Code puts in front of every event name a sender receives: `<publisher>.<name>/`. */
export const FAKE_EVENT_NAME_PREFIX = 'gemtalksystems.gemdb/';

interface FakeTelemetrySender {
  sendEventData(eventName: string, data?: Record<string, unknown>): void;
}

function isTelemetrySender(sender: unknown): sender is FakeTelemetrySender {
  return (
    typeof sender === 'object' &&
    sender !== null &&
    typeof (sender as Partial<FakeTelemetrySender>).sendEventData === 'function'
  );
}

/** Two-line insurance: nothing here reads `env` today, but `activate()` does. */
export const env = {
  machineId: 'fake-machine-id',
  appName: 'Visual Studio Code',
  uriScheme: 'vscode',
  remoteName: undefined as string | undefined,
  clipboard: {
    writeText: (text: string): Promise<void> => {
      __clipboard.text = text;
      return Promise.resolve();
    },
  },
  uiKind: UIKind.Desktop,
  createTelemetryLogger(
    sender: unknown,
    options?: { additionalCommonProperties?: Record<string, unknown> },
  ): {
    isUsageEnabled: boolean;
    isErrorsEnabled: boolean;
    onDidChangeEnableStates: (listener: () => void) => Disposable;
    logUsage: (
      name: string,
      data?: { properties?: Record<string, unknown>; measurements?: Record<string, number> },
    ) => void;
    logError: (name: string) => void;
    dispose: () => void;
  } {
    return {
      isUsageEnabled: false,
      isErrorsEnabled: false,
      onDidChangeEnableStates: () => new Disposable(() => {}),
      logUsage: (name, data) => {
        const properties = data?.properties;
        const common = { ...options?.additionalCommonProperties, ...FAKE_COMMON_PROPERTIES };
        if (isTelemetrySender(sender)) {
          sender.sendEventData(
            `${FAKE_EVENT_NAME_PREFIX}${name}`,
            properties
              ? { ...data, properties: { ...properties, ...common } }
              : { ...data, ...common },
          );
          return;
        }
        __telemetry.push({
          name,
          properties: properties ? { ...properties, ...common } : {},
          measurements: data?.measurements,
        });
      },
      logError: () => {},
      dispose: () => {},
    };
  },
};

/** Custom editors registered so far, by view type, with the options they were registered with. */
export const __customEditors = new Map<string, { provider: unknown; options: unknown }>();

/** A tree view as created, recording what it was asked to reveal. */
export interface FakeTreeView {
  id: string;
  options: unknown;
  message: string | undefined;
  description: string | undefined;
  reveals: Array<{ element: unknown; options: unknown }>;
  reveal(element: unknown, options?: unknown): Promise<void>;
  onDidChangeVisibility(listener: (event: { visible: boolean }) => void): Disposable;
  onDidExpandElement(listener: (event: { element: unknown }) => void): Disposable;
  onDidCollapseElement(listener: (event: { element: unknown }) => void): Disposable;
  /** Open or close a row, as the user's click on its twistie does. */
  toggle(element: unknown, open: boolean): void;
  dispose(): void;
}

/** Tree views created so far, by view id. */
export const __treeViews = new Map<string, FakeTreeView>();

/** The extension's URI handler, as `window.registerUriHandler` was given it. */
export const __uriHandler: { handler?: { handleUri(uri: { path: string; query: string }): void } } =
  {};

/** What was last written to the clipboard. */
export const __clipboard = { text: '' };

/** A webview panel as created: what its page was given, posted, and is told. */
export interface FakeWebviewPanel {
  viewType: string;
  title: string;
  options: unknown;
  /** Everything the extension posted to the page, in order. */
  posted: Record<string, unknown>[];
  webview: {
    html: string;
    postMessage(message: Record<string, unknown>): Promise<boolean>;
    onDidReceiveMessage(listener: (message: unknown) => void): Disposable;
  };
  onDidDispose(listener: () => void): Disposable;
  reveal(): void;
  dispose(): void;
  /** Send a message from the page, as its script's postMessage would. */
  receive(message: Record<string, unknown>): void;
  disposed: boolean;
}

/** Webview panels created so far, in order. */
export const __webviewPanels: FakeWebviewPanel[] = [];

export const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2 } as const;

export const window = {
  createOutputChannel(_name: string) {
    return {
      appendLine: (line: string) => __log.push(line),
      show: () => {},
      dispose: () => {},
    };
  },
  createStatusBarItem(_alignment?: unknown, _priority?: number): FakeStatusBarItem {
    return {
      text: '',
      tooltip: undefined,
      command: undefined,
      name: undefined,
      show: () => {},
      hide: () => {},
      dispose: () => {},
    };
  },
  registerFileDecorationProvider(provider: {
    provideFileDecoration(uri: Uri): unknown;
  }): Disposable {
    __fileDecorations.push(provider);
    return new Disposable(() => __fileDecorations.splice(__fileDecorations.indexOf(provider), 1));
  },
  registerUriHandler(handler: {
    handleUri(uri: { path: string; query: string }): void;
  }): Disposable {
    __uriHandler.handler = handler;
    return new Disposable(() => (__uriHandler.handler = undefined));
  },
  createWebviewPanel(viewType: string, title: string, _show: unknown, options?: unknown) {
    const received: Array<(message: unknown) => void> = [];
    const disposed: Array<() => void> = [];
    const panel: FakeWebviewPanel = {
      viewType,
      title,
      options,
      posted: [],
      disposed: false,
      webview: {
        html: '',
        postMessage: async (message: Record<string, unknown>) => {
          panel.posted.push(message);
          return true;
        },
        onDidReceiveMessage: (listener: (message: unknown) => void) => {
          received.push(listener);
          return new Disposable(() => received.splice(received.indexOf(listener), 1));
        },
      },
      onDidDispose: (listener: () => void) => {
        disposed.push(listener);
        return new Disposable(() => {});
      },
      reveal: () => {},
      dispose: () => {
        if (panel.disposed) return;
        panel.disposed = true;
        disposed.slice().forEach((listener) => listener());
      },
      receive: (message: Record<string, unknown>) => received.forEach((l) => l(message)),
    };
    __webviewPanels.push(panel);
    return panel;
  },
  setStatusBarMessage(_text: string, _timeout?: number): Disposable {
    return new Disposable(() => {});
  },
  registerTreeDataProvider(_viewId: string, _provider: unknown): Disposable {
    return new Disposable(() => {});
  },
  registerCustomEditorProvider(viewType: string, provider: unknown, options?: unknown): Disposable {
    __customEditors.set(viewType, { provider, options });
    return new Disposable(() => __customEditors.delete(viewType));
  },
  createTreeView(viewId: string, options: unknown): FakeTreeView {
    const expand: Array<(event: { element: unknown }) => void> = [];
    const collapse: Array<(event: { element: unknown }) => void> = [];
    const view: FakeTreeView = {
      id: viewId,
      options,
      message: undefined,
      description: undefined,
      reveals: [],
      reveal: async (element: unknown, revealOptions?: unknown) => {
        view.reveals.push({ element, options: revealOptions });
      },
      onDidChangeVisibility: (_listener: (event: { visible: boolean }) => void) =>
        new Disposable(() => {}),
      onDidExpandElement: (listener: (event: { element: unknown }) => void) => {
        expand.push(listener);
        return new Disposable(() => {});
      },
      onDidCollapseElement: (listener: (event: { element: unknown }) => void) => {
        collapse.push(listener);
        return new Disposable(() => {});
      },
      toggle: (element: unknown, open: boolean) =>
        (open ? expand : collapse).forEach((listener) => listener({ element })),
      dispose: () => {},
    };
    __treeViews.set(viewId, view);
    return view;
  },
  /** What the active notebook editor shows, if a test sets one. */
  activeNotebookEditor: undefined as { notebook: { uri: { toString(): string } } } | undefined,
  /** Answers undefined (Escape) unless a test spies on it. */
  showInputBox(_options?: unknown): Promise<string | undefined> {
    return Promise.resolve(undefined);
  },
  /** Answers undefined (Escape) unless a test spies on it. */
  showQuickPick<T>(_items: T[], _options?: unknown): Promise<T | undefined> {
    return Promise.resolve(undefined);
  },
  onDidChangeWindowState(_listener: (state: { focused: boolean }) => void): Disposable {
    return new Disposable(() => {});
  },
  showInformationMessage(_message: string, ..._items: unknown[]): Promise<string | undefined> {
    return Promise.resolve(undefined);
  },
  showWarningMessage(_message: string, ..._items: unknown[]): Promise<string | undefined> {
    return Promise.resolve(undefined);
  },
  showErrorMessage(_message: string, ..._items: unknown[]): Promise<string | undefined> {
    return Promise.resolve(undefined);
  },
  /**
   * A terminal that does nothing. Its options are kept in `__terminals`, so a
   * test can drive an extension terminal's pty: open it, read what it wrote,
   * close it.
   */
  createTerminal(nameOrOptions?: unknown): {
    show(): void;
    sendText(text: string): void;
    dispose(): void;
  } {
    __terminals.push(nameOrOptions as FakeTerminalOptions);
    const terminal = { show: () => {}, sendText: () => {}, dispose: () => {} };
    __openTerminals.push(terminal);
    return terminal;
  },
  /** Fires when a test calls `__closeTerminal`, as the editor does when the user closes one. */
  onDidCloseTerminal(listener: (terminal: unknown) => void): Disposable {
    __closeTerminalListeners.push(listener);
    return new Disposable(() => {
      __closeTerminalListeners.splice(__closeTerminalListeners.indexOf(listener), 1);
    });
  },
  /**
   * Progress is a pass-through here: run the callback and return its result.
   * The token never reports cancelled; a test that needs to cancel spies on
   * this and hands over a token it can drive.
   */
  withProgress<T>(
    _options: unknown,
    task: (
      progress: { report: (value: { message?: string }) => void },
      token: {
        isCancellationRequested: boolean;
        onCancellationRequested: (listener: () => void) => { dispose(): void };
      },
    ) => Thenable<T>,
  ): Thenable<T> {
    return task(
      { report: () => {} },
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) },
    );
  },
};

export const commands = {
  registerCommand(id: string, callback: (...args: unknown[]) => unknown): Disposable {
    __commands.set(id, callback);
    return new Disposable(() => __commands.delete(id));
  },
  executeCommand(id: string, ...args: unknown[]): unknown {
    return __commands.get(id)?.(...args);
  },
};

export const ProgressLocation = { Notification: 15 } as const;

/** Minimal event plumbing, enough for a tree view's change emitter. */
export class EventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];
  readonly event = (listener: (value: T) => void): { dispose(): void } => {
    this.listeners.push(listener);
    return { dispose: () => this.listeners.splice(this.listeners.indexOf(listener), 1) };
  };
  fire(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }
  dispose(): void {
    this.listeners = [];
  }
}

export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 } as const;

export const InputBoxValidationSeverity = { Info: 1, Warning: 2, Error: 3 } as const;

export class MarkdownString {
  constructor(public value: string = '') {}
  appendMarkdown(text: string): this {
    this.value += text;
    return this;
  }
}

export class TreeItem {
  id?: string;
  description?: string;
  tooltip?: string | MarkdownString;
  iconPath?: unknown;
  resourceUri?: Uri;
  contextValue?: string;
  command?: unknown;
  constructor(
    readonly label: string,
    readonly collapsibleState: number = 0,
  ) {}
}

export class ThemeColor {
  constructor(readonly id: string) {}
}

/** Just a URI's parts, as `Uri.from` takes them. */
export class Uri {
  constructor(
    readonly scheme: string,
    readonly path: string,
    readonly query = '',
  ) {}
  static from(parts: { scheme: string; path?: string; query?: string }): Uri {
    return new Uri(parts.scheme, parts.path ?? '', parts.query ?? '');
  }
  toString(): string {
    return `${this.scheme}:${this.path}${this.query ? `?${this.query}` : ''}`;
  }
}

export class FileDecoration {
  constructor(
    readonly badge?: string,
    readonly tooltip?: string,
    readonly color?: ThemeColor,
  ) {}
}

/** The file decoration providers registered, as a tree view would ask them. */
export const __fileDecorations: Array<{ provideFileDecoration(uri: Uri): unknown }> = [];

export class ThemeIcon {
  constructor(
    readonly id: string,
    readonly color?: ThemeColor,
  ) {}
}

/**
 * Enough of the notebook API to drive the kernel without an editor.
 *
 * This is the largest thing the stub fakes, and it is here for one reason: the
 * controller's `executeHandler` is the entry point VS Code itself calls, so
 * capturing it lets a test exercise the real path rather than a private method
 * reached through a back door. What is faked is only the recording surface —
 * which cells were started, in what order, and what output they ended with.
 * Whether VS Code offers the controller in the kernel picker is VS Code's
 * business and is not modelled here.
 */
export class NotebookCellOutputItem {
  constructor(
    readonly data: string,
    readonly mime: string,
  ) {}

  static text(value: string, mime = 'text/plain'): NotebookCellOutputItem {
    return new NotebookCellOutputItem(value, mime);
  }

  static error(err: Error): NotebookCellOutputItem {
    return new NotebookCellOutputItem(err.message, 'application/vnd.code.notebook.error');
  }
}

export class NotebookCellOutput {
  constructor(readonly items: NotebookCellOutputItem[]) {}
}

export interface FakeExecution {
  cell: unknown;
  executionOrder?: number;
  started: boolean;
  success?: boolean;
  output: NotebookCellOutput[];
}

export interface FakeController {
  id: string;
  notebookType: string;
  supportedLanguages?: string[];
  supportsExecutionOrder?: boolean;
  description?: string;
  executeHandler?: (cells: unknown[]) => unknown;
  interruptHandler?: (notebook: unknown) => unknown;
  /** Every execution this controller created, in the order it created them. */
  executions: FakeExecution[];
  createNotebookCellExecution(cell: unknown): {
    executionOrder?: number;
    start(): void;
    end(success: boolean): void;
    replaceOutput(output: NotebookCellOutput[]): void;
    appendOutput(output: NotebookCellOutput[]): void;
  };
  dispose(): void;
}

export const NotebookCellKind = { Markup: 1, Code: 2 } as const;

/** What `debug.startDebugging` answers; a test sets it to false to refuse, or to an Error to reject. */
export const __debugStartResult: { value: boolean | Error } = { value: true };

/** What `debug.startDebugging` was asked to start, for a test to inspect. */
export const __debugStarts: unknown[] = [];
/** The options each of those starts passed. */
export const __debugStartOptions: unknown[] = [];

/** Debug adapter factories registered so far, by debug type. */
export const __debugFactories = new Map<string, unknown>();

export const debug = {
  registerDebugAdapterDescriptorFactory: (type: string, factory: unknown) => {
    __debugFactories.set(type, factory);
    return new Disposable(() => __debugFactories.delete(type));
  },
  startDebugging: (
    _folder: unknown,
    configuration: unknown,
    options?: unknown,
  ): Promise<boolean> => {
    __debugStarts.push(configuration);
    __debugStartOptions.push(options);
    const result = __debugStartResult.value;
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  },
  stopDebugging: (): Promise<void> => Promise.resolve(),
  activeDebugSession: undefined as { id: string; type: string } | undefined,
  /** The frame selected in Call Stack; a test sets it to a `DebugStackFrame`. */
  activeStackItem: undefined as unknown,
  /** The gutter's breakpoints; a test fills it with `SourceBreakpoint`s. */
  breakpoints: [] as unknown[],
};

/** A gutter breakpoint, with just the location shape red dots read. */
/** A frame selected in Call Stack. */
export class DebugStackFrame {
  constructor(
    readonly session: { id: string; type: string; name?: string; customRequest: unknown },
    readonly threadId: number,
    readonly frameId: number,
  ) {}
}

export class SourceBreakpoint {
  constructor(
    readonly location: {
      uri: { scheme: string; fsPath: string };
      range: { start: { line: number } };
    },
    readonly enabled = true,
    readonly condition?: string,
    readonly hitCondition?: string,
    readonly logMessage?: string,
  ) {}
}

export class DebugAdapterInlineImplementation {
  constructor(readonly implementation: unknown) {}
}

/** Controllers created so far, so a test can reach the one under test. */
export const __controllers: FakeController[] = [];

export const notebooks = {
  createNotebookController(id: string, notebookType: string, _label: string): FakeController {
    const controller: FakeController = {
      id,
      notebookType,
      executions: [],
      createNotebookCellExecution(cell: unknown) {
        const record: FakeExecution = { cell, started: false, output: [] };
        controller.executions.push(record);
        return {
          set executionOrder(order: number | undefined) {
            record.executionOrder = order;
          },
          get executionOrder(): number | undefined {
            return record.executionOrder;
          },
          start: () => {
            record.started = true;
          },
          end: (success: boolean) => {
            record.success = success;
          },
          replaceOutput: (output: NotebookCellOutput[]) => {
            record.output = output;
          },
          appendOutput: (output: NotebookCellOutput[]) => {
            record.output = [...record.output, ...output];
          },
        };
      },
      dispose: () => {},
    };
    __controllers.push(controller);
    return controller;
  },
};

/** What `createTerminal` was given; `pty` is there for an extension terminal. */
export interface FakeTerminalOptions {
  name?: string;
  pty?: {
    onDidWrite: (listener: (text: string) => void) => { dispose(): void };
    open(): void;
    close(): void;
    handleInput?(data: string): void;
  };
}
export const __terminals: FakeTerminalOptions[] = [];
/** The terminal objects `createTerminal` handed back, oldest first. */
export const __openTerminals: object[] = [];
const __closeTerminalListeners: Array<(terminal: unknown) => void> = [];
/** Close a terminal the way the editor reports it to `onDidCloseTerminal`. */
export function __closeTerminal(terminal: object): void {
  for (const listener of [...__closeTerminalListeners]) listener(terminal);
}
/**
 * Close every terminal still open, so a test that failed half way does not
 * leave a setup script waiting for the next test to finish it.
 */
export function __closeAllTerminals(): void {
  for (const terminal of __openTerminals.splice(0)) __closeTerminal(terminal);
}

export const workspace = {
  notebookDocuments: [] as unknown[],
  /** Trusted unless a test says otherwise. */
  isTrusted: true,
  getConfiguration(section: string) {
    return {
      get<T>(key: string, fallback: T): T {
        const value = settings.get(`${section}.${key}`);
        return (value as T) ?? fallback;
      },
    };
  },
  /** No open documents by default — `runFile` reads a saved file either way. */
  textDocuments: [] as {
    uri: { toString(): string };
    isDirty: boolean;
    save(): Promise<boolean>;
  }[],
  onDidCloseNotebookDocument(_listener: (notebook: unknown) => void): Disposable {
    return new Disposable(() => {});
  },
  onDidRenameFiles(
    _listener: (event: { files: { oldUri: unknown; newUri: unknown }[] }) => void,
  ): Disposable {
    return new Disposable(() => {});
  },
  /** The Packages view saves nothing here; a save only re-colours it. */
  onDidSaveTextDocument(_listener: (doc: unknown) => void): Disposable {
    return new Disposable(() => {});
  },
  /** The Packages view's deployed-source documents. */
  registerTextDocumentContentProvider(_scheme: string, _provider: unknown): Disposable {
    return new Disposable(() => {});
  },
  /** The Packages view watches the MCP router's state file; nothing changes here. */
  createFileSystemWatcher(_pattern: unknown) {
    const none = (_listener: (uri: unknown) => void): Disposable => new Disposable(() => {});
    return {
      onDidCreate: none,
      onDidChange: none,
      onDidDelete: none,
      dispose(): void {},
    };
  },
  onDidChangeConfiguration(listener: ConfigurationListener): Disposable {
    __configurationListeners.push(listener);
    return new Disposable(() => {
      __configurationListeners.splice(__configurationListeners.indexOf(listener), 1);
    });
  },
};
