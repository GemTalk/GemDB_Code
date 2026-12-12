import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * The database engine version this release of GemDB was built and tested
 * against.
 *
 * Unlike Jasper — which lists the whole download catalog and lets the user
 * choose — GemDB pins one version on purpose. A new developer should not have
 * to know which GemStone releases Grail supports; they should get a
 * combination we have actually run. `gemdb.engineVersion` exists as an escape
 * hatch for our own development against unreleased builds.
 *
 * A 4.0 alpha is what Grail supports: upstream removed 3.7.x outright, and its
 * installers now refuse anything below 4.0. The build matters as well as the
 * version — Grail requires a 4.0 of 2026-07-29 or later, which is what makes
 * an alpha the pin rather than a released 3.7.
 *
 * The version string is the whole of it, the `a10` suffix included: it names the
 * product directory, the download, and the GCI library GemDB loads
 * (`libgcits-4.0.0.a10-64.dylib`).
 *
 * a8 is the first pin move that does not orphan every existing database: an
 * a5 database is upgraded in place (`ENGINE_UPGRADES` in database.ts). A pin
 * move adds its pair there once the upgrade has been run on it; without one,
 * every database an older engine wrote is refused, as before.
 *
 * **Do not count on an old alpha staying downloadable.** 4.0.0.Alpha1 was the
 * pin until 2026-09-16, when 4.0.0.a2 replaced it and the Alpha1 directory
 * started answering 404 the same day — so a stale pin here can stop being
 * downloadable on any platform, not merely be old. a2 was still listed beside
 * a3 when a3 arrived on 2026-09-24, and a3 beside a4 when a4 arrived on
 * 2026-09-28 — by which time a2 answered 404. a5 arrived on 2026-10-17 with
 * both a3 and a4 still listed. So the catalog does not always drop the
 * previous alpha at once, but nothing promises it keeps one. a8 arrived with
 * a5 still listed (checked 2026-10-27). a10 arrived on 2026-12-08 with a8 and
 * a9 still listed and a5 answering 404 (checked 2026-12-09); GemDB skipped a9.
 * Note the
 * spelling changed at a2: `Alpha1` to a lowercase `a2`. That is upstream's to
 * choose and nothing here should try to normalise it, but it does mean a
 * version cannot be derived by incrementing the last one.
 */
export const PINNED_ENGINE_VERSION = '4.0.0.a10';

/**
 * GemDB manages exactly one database, with fixed names. Hiding the naming is
 * most of what separates this extension from Jasper: there is no database
 * list, no stone picker, and nothing to name.
 *
 * The NetLDI is deliberately NOT called `gs64ldi`, the conventional name that
 * `/etc/services` maps to port 50377. A developer who also runs Jasper very
 * likely has a `gs64ldi` already, and two NetLDIs cannot share a name. Ours
 * takes whatever port it is given; callers that need the port read it back
 * from `gslist` (see processes.ts).
 */
export const STONE_NAME = 'gemdb';
export const NETLDI_NAME = 'gemdbldi';
export const DB_DIR_NAME = 'db';

/**
 * The account every notebook, Shell, Python run and MCP worker uses on the
 * database GemDB manages.
 *
 * Deliberately not DataCurator. The stone's free-space threshold exempts
 * DataCurator and SystemUser by name: below it, other accounts cannot log in,
 * and an idle one holding the oldest commit record is ended after
 * `STN_DISKFULL_TERMINATION_INTERVAL` — measured, and wanted, because losing
 * a little uncommitted work beats a repository with no room left to collect
 * garbage in (docs/repository-space.md). It holds `CodeModification`, to
 * define classes, and `CreateOnetimePassword`, for the MCP server's gem, and
 * nothing administrative: maintenance logs in as {@link ADMIN_USER} on a
 * session of its own. Created by `ensureDatabaseAccount` (account.ts), the
 * same way GemDB Cloud's image creates its customer account.
 */
export const DB_USER = 'gemdb';

/**
 * The stock administrator account, which GemDB uses only for its own
 * maintenance: creating {@link DB_USER}, collecting garbage, checkpoints,
 * listing and stopping sessions, provisioning the MCP read-only user, and
 * stopping the stone. Never for the user's own work.
 */
export const ADMIN_USER = 'DataCurator';
export const ADMIN_PASSWORD = 'swordfish';

/** The stock SystemUser password, for the two things only SystemUser may do. */
export const SYSTEM_USER_PASSWORD = 'swordfish';

/** What an external database's account defaults to: the stock one. */
const EXTERNAL_DEFAULT_USER = 'DataCurator';
const EXTERNAL_DEFAULT_PASSWORD = 'swordfish';

/**
 * A database someone else installed and runs, which GemDB only connects to.
 *
 * The case this exists for is a hosted machine — a cloud droplet, a shared
 * server — where an administrator installs the engine, runs the stone and
 * NetLDI as their own services, and gives the developer an ordinary database
 * account. GemDB then does the per-user half of its job (stage and file in
 * Grail, run the MCP server, open sessions) and none of the machine half: it
 * downloads no engine, creates no database, asks for no shared memory, and
 * never starts or stops a process. That last one is the point rather than a
 * convenience. The administrator's stone runs as another OS user, and GemDB
 * starting one on the same extent as the developer would hand the developer
 * the stone's identity — and with it passwordless logins as any user.
 *
 * Switched on by `gemdb.externalDatabase.gemstone`, the product directory,
 * because nothing else about an external database can be found without it.
 */
export interface ExternalDatabase {
  /** The engine's product directory: GEMSTONE. */
  gemstone: string;
  /** Where the engine keeps its lock files: GEMSTONE_GLOBAL_DIR. */
  globalDirectory: string;
  stone: string;
  netldi: string;
  user: string;
  /** A file whose first line is the password, or undefined for the stock one. */
  passwordFile: string | undefined;
}

/** The external database GemDB is configured to use, or undefined for its own. */
export function externalDatabase(): ExternalDatabase | undefined {
  const config = vscode.workspace.getConfiguration('gemdb');
  const setting = (key: string, fallback: string): string =>
    String(config.get<string>(`externalDatabase.${key}`, fallback) ?? '').trim() || fallback;
  const gemstone = setting('gemstone', '');
  if (!gemstone) return undefined;
  const passwordFile = setting('passwordFile', '');
  return {
    gemstone: expandHome(gemstone),
    globalDirectory: expandHome(setting('globalDirectory', '/opt/gemstone')),
    stone: setting('stone', 'gs64stone'),
    netldi: setting('netldi', 'gs64ldi'),
    user: setting('user', EXTERNAL_DEFAULT_USER),
    passwordFile: passwordFile ? expandHome(passwordFile) : undefined,
  };
}

export function isExternalDatabase(): boolean {
  return externalDatabase() !== undefined;
}

/** The stone GemDB logs in to. */
export function stoneName(): string {
  return externalDatabase()?.stone ?? STONE_NAME;
}

/** The NetLDI GemDB's sessions are forked through. */
export function netldiName(): string {
  return externalDatabase()?.netldi ?? NETLDI_NAME;
}

/** The database account every GemDB session, installer and router logs in as. */
export function dbUser(): string {
  return externalDatabase()?.user ?? DB_USER;
}

/**
 * The password for {@link dbUser}.
 *
 * Read from a file rather than a setting so that it never sits in
 * `settings.json`, which is synced, shared and pasted into bug reports. The
 * administrator writes the file, readable only by the developer's OS account,
 * and GemDB reads it on every use — so a password changed on the server is
 * picked up without touching the editor.
 */
export function dbPassword(): string {
  const external = externalDatabase();
  const file = external ? external.passwordFile : databasePasswordPath();
  if (!file) return EXTERNAL_DEFAULT_PASSWORD;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(
      `Cannot read the database password from ${file}` +
        (external ? ' (gemdb.externalDatabase.passwordFile)' : '') +
        `: ${e instanceof Error ? e.message : String(e)}`,
      { cause: e },
    );
  }
  const password = text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (!password) throw new Error(`The database password file ${file} is empty.`);
  return password;
}

/**
 * Where the password for {@link DB_USER} is kept on a database GemDB manages:
 * beside its configuration, readable only by this OS account. Generated when
 * the account is created; it is not a security boundary on its own — the
 * stock administrator passwords are well known — but it keeps the account's
 * password out of settings and out of the wrapper's source.
 */
export function databasePasswordPath(): string {
  return path.join(rootPath(), DB_DIR_NAME, 'conf', 'gemdb.password');
}

/**
 * The account GemDB's own maintenance logs in as: DataCurator on a database
 * GemDB manages; on an external one, the configured account, which is all
 * GemDB knows of it — and which the administrator may not have given the
 * privileges maintenance needs.
 */
export function adminAccount(): { user: string; password: string } {
  return isExternalDatabase()
    ? { user: dbUser(), password: dbPassword() }
    : { user: ADMIN_USER, password: ADMIN_PASSWORD };
}

function expandHome(p: string): string {
  return path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));
}

/** Minimum shared memory the engine needs, in GB, for both shmmax and shmall. */
export const REQUIRED_SHARED_MEMORY_GB = 1;

/**
 * How long `stopstone` waits for the stone to go down and release its shared
 * memory. Its own default is -1 — wait forever — which turns a stone that
 * accepts a stop but cannot finish it into a progress notification that never
 * ends. A bounded wait makes that a failure GemDB can report and offer to
 * override instead.
 */
export const STOP_TIMEOUT_SECONDS = 10;

/**
 * Resolved engine version: the user's override if set, otherwise the version
 * of an external database's engine, otherwise the pin.
 *
 * An external engine is whatever the administrator installed, and the version
 * names the GCI library GemDB loads from it, so it is read from the product's
 * own `version.txt` (its second line starts with the version) rather than
 * assumed to be the pin.
 */
export function engineVersion(): string {
  const override = vscode.workspace
    .getConfiguration('gemdb')
    .get<string>('engineVersion', '')
    .trim();
  if (override) return override;
  const external = externalDatabase();
  if (external) return externalEngineVersion(external.gemstone) ?? PINNED_ENGINE_VERSION;
  return PINNED_ENGINE_VERSION;
}

/** The version an engine's `version.txt` reports, or undefined if unreadable. */
export function externalEngineVersion(gemstone: string): string | undefined {
  try {
    const lines = fs.readFileSync(path.join(gemstone, 'version.txt'), 'utf8').split(/\r?\n/);
    return /^(\d+\.\d+\.\d+\S*)\s/.exec(lines[1] ?? '')?.[1];
  } catch {
    return undefined;
  }
}

/** True when the user has overridden the pinned version. */
export function isEngineVersionOverridden(): boolean {
  return engineVersion() !== PINNED_ENGINE_VERSION;
}

/**
 * Everything GemDB creates lives under one directory.
 *
 * The default is `~/GemDB`, not `~/Documents/GemDB`: on macOS `~/Documents` is
 * commonly synced to iCloud Drive, and letting a sync daemon copy a live
 * database extent out from under the engine corrupts it.
 *
 * Every `gemdb.*` setting is `"scope": "machine"` in package.json, because each
 * one configures the machine's one database or its one MCP router, not a
 * folder. Three things follow. A repository's `.vscode/settings.json` cannot
 * set them — which matters most here, since uninstall deletes under this path
 * and a cloned repository must not get to choose where that is. Settings Sync
 * does not carry them to another machine, whose database is another database.
 * And in a remote window they are read from the remote's settings, where the
 * database is, rather than from the laptop's.
 */
export function rootPath(): string {
  return expandHome(vscode.workspace.getConfiguration('gemdb').get<string>('rootPath', '~/GemDB'));
}

/**
 * Whether an extension update's newer Grail is installed into a database that
 * already has one without anyone asking. Ignored from 1.7.0 to 1.9.0, while
 * that install broke stored data; kept in the manifest throughout, so a value
 * set before then means what it meant when it was set.
 */
export function reinstallPythonOnUpdate(): boolean {
  return vscode.workspace.getConfiguration('gemdb').get<boolean>('reinstallPythonOnUpdate', true);
}

/**
 * The port the bundled MCP server listens on, and why it is not 8000.
 *
 * The MCP server's own `run-server.sh` defaults to 8000, which is the right
 * default for a script a developer runs deliberately and the wrong one for
 * something GemDB starts on its own: 8000 is what Django, `python -m
 * http.server` and half of every developer's side projects bind, and the
 * router refuses a port that is already served. A port nobody else defaults to
 * costs nothing and never collides. 50390 sits just past the range the engine
 * uses for its own listeners (the conventional NetLDI port is 50377), so it
 * reads as "this belongs to the database" to anyone looking at `lsof`.
 *
 * Fixed rather than auto-selected on purpose. Every client outside VS Code is
 * registered by writing a literal URL into a configuration file the user owns,
 * so a port that moved between runs would silently break every one of them.
 */
export const DEFAULT_MCP_PORT = 50390;

/**
 * Whether GemDB installs and runs the MCP server at all.
 *
 * **Off by default, and that is a retreat from a measured failure rather than
 * caution.** The MCP server gives each connected client its own worker gem,
 * and nothing releases one when a client goes away without saying so: only a
 * `DELETE /mcp`, the router's thirty-minute idle reaper, or the router ending.
 * Reconnecting counts as a new client, so reloading a window or restarting an
 * agent leaves a gem behind each time — and against the Community Edition's
 * ten sessions, eight of those inside half an hour locks the user out of
 * their own database with GemStone error 4039. Measured on 2026-09-07: nine
 * `initialize` calls exhausted a real database and plain `topaz` could not
 * log in either.
 *
 * The fix belongs in the router, which is the only component that knows how
 * many gems it has opened: a cap on concurrent workers, and an idle timeout a
 * ten-session database can turn down. Until that exists, a user who asks for
 * this gets it and everyone else is left alone — the cost of the default being
 * wrong in this direction is a setting to flip, and in the other direction it
 * is losing access to your own data.
 *
 * See `docs/mcp-server.md`, "The session leak, found by running it".
 */
export function mcpEnabled(): boolean {
  return vscode.workspace.getConfiguration('gemdb').get<boolean>('mcp.enabled', false);
}

export function mcpPort(): number {
  const port = vscode.workspace.getConfiguration('gemdb').get<number>('mcp.port', DEFAULT_MCP_PORT);
  // A setting is whatever the user typed into settings.json, including 0, -1 or
  // 99999. Fall back rather than fork a router that cannot bind.
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_MCP_PORT;
}

/**
 * Whether agents log in as a GemStone user that cannot commit.
 *
 * Every tool stays, `eval_python` included: read-only is a property of the
 * database user the workers run as (`McpReadOnly`, commits disabled -- see
 * `ensureReadOnlyUser` in mcp.ts), not a list of hidden tools, which could
 * never have been a boundary. Off by default. The tools that matter here run
 * Python and Smalltalk in the database and commit the result, which is the
 * entire reason to point an agent at GemDB; it is the user's own local database
 * on their own machine, and the switch is here for whoever wants agents unable
 * to change it.
 */
export function mcpReadOnly(): boolean {
  return vscode.workspace.getConfiguration('gemdb').get<boolean>('mcp.readOnly', false);
}

/**
 * A number setting that may be absent, mistyped, or — in the GemDB Shell,
 * where settings arrive through the environment (`cliVscode.ts`) — a string.
 * Negative and unreadable values fall back rather than meaning "always".
 */
function nonNegativeSetting(key: string, fallback: number): number {
  const value = Number(vscode.workspace.getConfiguration('gemdb').get<unknown>(key, fallback));
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export const DEFAULT_ABORT_IDLE_MINUTES = 10;
export const DEFAULT_GARBAGE_COLLECTION_HOURS = 24;

/**
 * Minutes a session may sit idle before GemDB aborts its transaction — only
 * ever when that loses nothing — so it stops holding back garbage collection.
 * 0 turns it off. See `GciSession.abortIfClean`.
 */
export function abortIdleSessionsAfterMinutes(): number {
  return nonNegativeSetting(
    'maintenance.abortIdleSessionsAfterMinutes',
    DEFAULT_ABORT_IDLE_MINUTES,
  );
}

/**
 * Hours between scheduled garbage collections. 0 collects only when the
 * database is running out of room. See `maintenance.ts`.
 */
export function garbageCollectionIntervalHours(): number {
  return nonNegativeSetting(
    'maintenance.garbageCollectionIntervalHours',
    DEFAULT_GARBAGE_COLLECTION_HOURS,
  );
}

export const DEFAULT_STATISTICS_INTERVAL_SECONDS = 20;
export const DEFAULT_KEEP_STATISTICS_DAYS = 14;

/** Whether the stone records statistics while it runs. See `statmonitor.ts`. */
export function collectStatistics(): boolean {
  return vscode.workspace.getConfiguration('gemdb').get<boolean>('statistics.collect', true);
}

/** Seconds between samples, in the whole seconds statmonitor takes: 1 to a day. */
export function statisticsIntervalSeconds(): number {
  const value = Number(
    vscode.workspace
      .getConfiguration('gemdb')
      .get<unknown>('statistics.intervalSeconds', DEFAULT_STATISTICS_INTERVAL_SECONDS),
  );
  return Number.isInteger(value) && value >= 1 && value <= 86400
    ? value
    : DEFAULT_STATISTICS_INTERVAL_SECONDS;
}

/** Days a statistics file is kept once it is no longer written. 0 keeps them all. */
export function keepStatisticsDays(): number {
  return nonNegativeSetting('statistics.keepDays', DEFAULT_KEEP_STATISTICS_DAYS);
}
