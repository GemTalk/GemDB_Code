import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __setSetting } from '../__mocks__/vscode';
import {
  DatabaseUpgradeNeededError,
  DatabaseVersionError,
  ENGINE_UPGRADES,
  IMAGE_RECORD,
  INITIAL_EXTENT,
  assertDatabaseHasRowan,
  assertDatabaseMatchesEngine,
  compareEngineVersions,
  judgeRepositoryVersion,
  parseRepositoryVersion,
  pendingEngineUpgrade,
  repositoryVersion,
} from '../database';
import { databasePath, extentPath } from '../paths';

/**
 * Refusing a database an older engine wrote.
 *
 * Worth testing rather than trusting, because the failure it replaces looks
 * like success for a while: measured moving 3.7.5 → 4.0.0.Alpha1, the new
 * stone starts on the old repository and `gslist` reports it OK, so the status
 * bar says the database is running and only the first login fails — with
 * GemStone error 4045, which names neither the cause nor the cure.
 *
 * `copydbf` is stubbed with a script that prints what the real one prints. The
 * parsing and the decision are what can be wrong here; that the engine ships
 * `bin/copydbf` is not.
 */

let root: string;
let engine: string;

/** Verbatim `copydbf -i` output, captured on 2026-09-11. */
function copydbfOutput(version: string): string {
  return [
    `Source file: ${extentPath()}`,
    '   File type: extent  fileId: 0 in a repository with 1 files',
    '   File size: 134217728 bytes (128 MB), 8192 records',
    '   ByteOrder: LSB first  compatibilityLevel: 855 ',
    '   Extent was shutdown cleanly; no recovery needed.',
    `   GemStone Version: ${version}, Wed Mar 11 17:17:05 2026 (branch 3.7.5), cf61017e7c0c`,
    '   Encryption: NONE',
    '',
  ].join('\n');
}

/** An engine directory whose only real content is a `copydbf` that answers. */
function fakeEngine(reply: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemdb-engine-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  const script = path.join(dir, 'bin', 'copydbf');
  fs.writeFileSync(script, `#!/bin/sh\ncat <<'OUT'\n${reply}OUT\n`);
  fs.chmodSync(script, 0o755);
  return dir;
}

function makeExtent(): void {
  fs.mkdirSync(path.join(databasePath(), 'data'), { recursive: true });
  fs.writeFileSync(extentPath(), 'not really an extent');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gemdb-dbver-'));
  __setSetting('gemdb.rootPath', root);
  engine = '';
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (engine) fs.rmSync(engine, { recursive: true, force: true });
});

describe('reading the version out of copydbf', () => {
  it('takes the release and stops at the comma', () => {
    expect(parseRepositoryVersion(copydbfOutput('4.0.0.a5'))).toBe('4.0.0.a5');
    expect(parseRepositoryVersion(copydbfOutput('3.7.5'))).toBe('3.7.5');
  });

  it('answers undefined for output with no version line', () => {
    expect(parseRepositoryVersion('')).toBeUndefined();
    expect(parseRepositoryVersion('copydbf: cannot open the file')).toBeUndefined();
  });
});

describe('the guard in front of a database', () => {
  it('says nothing when there is no database yet', () => {
    engine = fakeEngine(copydbfOutput('3.7.5'));
    // Nothing to be wrong about: a first install creates the database from
    // this engine's own extent moments later.
    expect(repositoryVersion(engine)).toBeUndefined();
    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a5')).not.toThrow();
  });

  it('says nothing when the database matches the engine', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a5'));
    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a5')).not.toThrow();
  });

  it('refuses a database an older engine wrote, and says what to do', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('3.7.5'));

    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a5')).toThrow(DatabaseVersionError);
    try {
      assertDatabaseMatchesEngine(engine, '4.0.0.a5');
    } catch (e) {
      const message = (e as Error).message;
      // Both versions, the path to delete, and a warning: everything the user
      // needs is in the message, because there is no upgrade to offer from 3.7.
      expect(message).toContain('3.7.5');
      expect(message).toContain('4.0.0.a5');
      expect(message).toContain(databasePath());
      expect(message).toMatch(/delete/i);
    }
  });

  it('refuses one alpha against another when there is no measured upgrade', () => {
    // Every pin move has been alpha to alpha. Measured for Alpha1 -> a2 on 2026-09-16, a2 -> a3
    // on 2026-09-24, a3 -> a4 on 2026-09-28 and a4 -> a5 on 2026-10-18: the older extent still
    // reports `compatibilityLevel: 855` under the newer engine, so the stone starts and only
    // the logins fail. a4 -> a8 is not a pair GemDB upgrades (an a4 database has no Rowan), so
    // it is still refused, with the directory to delete.
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a4'));

    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a8')).toThrow(DatabaseVersionError);
    try {
      assertDatabaseMatchesEngine(engine, '4.0.0.a8');
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toContain('4.0.0.a4');
      expect(message).toContain('4.0.0.a8');
      expect(message).toMatch(/delete/i);
      // And says which database it could have upgraded.
      expect(message).toContain('only from GemStone 4.0.0.a5');
    }
  });

  it('stops an a5 database under a8 with the way to upgrade it, not to delete it', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a5'));

    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a8')).toThrow(
      DatabaseUpgradeNeededError,
    );
    try {
      assertDatabaseMatchesEngine(engine, '4.0.0.a8');
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toContain('4.0.0.a5');
      expect(message).toContain('4.0.0.a8');
      expect(message).toMatch(/upgrade it in place/);
      expect(message).not.toMatch(/delete/i);
    }
    expect(pendingEngineUpgrade(engine, '4.0.0.a8')).toEqual({
      from: '4.0.0.a5',
      to: '4.0.0.a8',
    });
  });

  it('lets an upgradable database through setup, which touches no database', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a5'));
    expect(() =>
      assertDatabaseMatchesEngine(engine, '4.0.0.a8', { allowUpgrade: true }),
    ).not.toThrow();
  });

  it('never lets setup through a database it cannot upgrade', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a4'));
    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a8', { allowUpgrade: true })).toThrow(
      DatabaseVersionError,
    );
  });

  it('refuses a database a newer engine wrote, and does not advise deleting it', () => {
    makeExtent();
    engine = fakeEngine(copydbfOutput('4.0.0.a8'));

    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a5', { allowUpgrade: true })).toThrow(
      DatabaseVersionError,
    );
    try {
      assertDatabaseMatchesEngine(engine, '4.0.0.a5');
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toMatch(/newer/);
      expect(message).toContain('untouched');
      expect(message).not.toMatch(/delete/i);
    }
    expect(pendingEngineUpgrade(engine, '4.0.0.a5')).toBeUndefined();
  });

  it('stays out of the way when copydbf cannot answer', () => {
    // An unreadable extent is the engine's to report when it opens the file.
    // Refusing to start on the strength of a failed probe would turn a
    // question into an outage.
    makeExtent();
    engine = fs.mkdtempSync(path.join(os.tmpdir(), 'gemdb-engine-'));
    expect(repositoryVersion(engine)).toBeUndefined();
    expect(() => assertDatabaseMatchesEngine(engine, '4.0.0.a5')).not.toThrow();
    fs.rmSync(engine, { recursive: true, force: true });
    engine = '';
  });
});

describe('ordering engine versions', () => {
  it('reads both alpha spellings, and puts an alpha before its release', () => {
    expect(compareEngineVersions('4.0.0.a5', '4.0.0.a8')).toBe(-1);
    expect(compareEngineVersions('4.0.0.a8', '4.0.0.a5')).toBe(1);
    expect(compareEngineVersions('4.0.0.a10', '4.0.0.a9')).toBe(1);
    expect(compareEngineVersions('4.0.0.Alpha1', '4.0.0.a2')).toBe(-1);
    expect(compareEngineVersions('3.7.5', '4.0.0.a5')).toBe(-1);
    expect(compareEngineVersions('4.0.0.a8', '4.0.0')).toBe(-1);
    expect(compareEngineVersions('4.0.0.a8', '4.0.0.a8')).toBe(0);
  });

  it('answers undefined for a version it cannot read', () => {
    expect(compareEngineVersions('4.0.0.beta', '4.0.0.a8')).toBeUndefined();
    expect(compareEngineVersions('', '4.0.0.a8')).toBeUndefined();
  });
});

describe('judging the database against the engine', () => {
  it('upgrades exactly the measured pairs', () => {
    expect(ENGINE_UPGRADES).toContainEqual({ from: '4.0.0.a5', to: '4.0.0.a8' });
    expect(judgeRepositoryVersion('4.0.0.a5', '4.0.0.a8')).toEqual({
      kind: 'upgrade',
      from: '4.0.0.a5',
      to: '4.0.0.a8',
    });
    // An overridden engine the upgrade has not been run against is not offered it.
    expect(judgeRepositoryVersion('4.0.0.a5', '4.0.0.a9').kind).toBe('older');
    expect(judgeRepositoryVersion('4.0.0.a8', '4.0.0.a9').kind).toBe('older');
  });

  it('upgrades to a10 from a8, and from a5 for a database 1.10.0 never saw', () => {
    for (const from of ['4.0.0.a8', '4.0.0.a5']) {
      expect(ENGINE_UPGRADES).toContainEqual({ from, to: '4.0.0.a10' });
      expect(judgeRepositoryVersion(from, '4.0.0.a10')).toEqual({
        kind: 'upgrade',
        from,
        to: '4.0.0.a10',
      });
    }
    // a10 sorts after a8 and a9: the alpha number is compared as a number.
    expect(compareEngineVersions('4.0.0.a8', '4.0.0.a10')).toBe(-1);
    expect(compareEngineVersions('4.0.0.a10', '4.0.0.a9')).toBe(1);
    expect(judgeRepositoryVersion('4.0.0.a10', '4.0.0.a8').kind).toBe('newer');
  });

  it('sorts everything else into match, older, newer or unknown', () => {
    expect(judgeRepositoryVersion(undefined, '4.0.0.a8').kind).toBe('matches');
    expect(judgeRepositoryVersion('4.0.0.a8', '4.0.0.a8').kind).toBe('matches');
    expect(judgeRepositoryVersion('3.7.5', '4.0.0.a8').kind).toBe('older');
    expect(judgeRepositoryVersion('4.0.0.a9', '4.0.0.a8').kind).toBe('newer');
    expect(judgeRepositoryVersion('something else', '4.0.0.a8').kind).toBe('unknown');
  });

  it('takes its pairs from the caller, so a pin move only adds one', () => {
    const pairs = [{ from: '4.0.0.a8', to: '4.0.0.a9' }];
    expect(judgeRepositoryVersion('4.0.0.a8', '4.0.0.a9', pairs).kind).toBe('upgrade');
    expect(judgeRepositoryVersion('4.0.0.a5', '4.0.0.a8', pairs).kind).toBe('older');
  });
});

// Up to 1.8 GemDB created its database from the engine's plain extent0.dbf,
// which has no Rowan; Grail and the MCP server now install only through Rowan,
// and the engine version is the same, so only the image record tells them apart.
describe('a database created without Rowan', () => {
  const recordImage = () => {
    fs.mkdirSync(path.join(databasePath(), 'conf'), { recursive: true });
    fs.writeFileSync(path.join(databasePath(), 'conf', IMAGE_RECORD), `${INITIAL_EXTENT}\n`);
  };

  it('is refused, with the folder to delete and a warning', () => {
    makeExtent();

    expect(() => assertDatabaseHasRowan()).toThrow(DatabaseVersionError);
    try {
      assertDatabaseHasRowan();
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toMatch(/Rowan/);
      expect(message).toContain(databasePath());
      expect(message).toMatch(/delete/i);
    }
  });

  it('is not what a database created from the Rowan image is taken for', () => {
    makeExtent();
    recordImage();

    expect(() => assertDatabaseHasRowan()).not.toThrow();
  });

  it('says nothing before there is a database', () => {
    expect(() => assertDatabaseHasRowan()).not.toThrow();
  });

  it('leaves an external database, whose image is its administrator’s, alone', () => {
    makeExtent();
    __setSetting('gemdb.externalDatabase.gemstone', '/opt/gemstone/product');

    expect(() => assertDatabaseHasRowan()).not.toThrow();
    __setSetting('gemdb.externalDatabase.gemstone', '');
  });
});
