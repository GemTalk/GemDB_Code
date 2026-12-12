import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stageGrail } from '../grail';
import {
  DEPLOYED_QUERY,
  DeployedAnswer,
  PROJECTS_QUERY,
  loadedGroups,
  parseDeployed,
  parseProjects,
  statusOf,
} from '../packages';
import { ensureProcesses, isRunning, stopNetldi, stopStone } from '../processes';
import { oneShotPythonQuery, parsePythonAnswer, runPython } from '../pythonQueries';
import { extensionQuery } from '../savedObjects';
import { SessionOwner, logoutAll } from '../session';
import { createDatabaseWithPython, Fixture, haveTestExtent, makeFixture } from './fixture';

/**
 * The Packages view's two reads, against a real database: the Rowan projects
 * it lists under Runtime and System, and what Grail says is deployed.
 *
 * Both run as the view runs them, in the extension's own session through
 * `extensionQuery`. The deployed read depends on the bundled Grail and the
 * engine's Rowan: a Grail without `gemdb.modules.deployed()` answers "Grail too
 * old", one with it on a Rowan without the source registry answers "Rowan too
 * old" (what the view says in each case), and with both it answers rows, which
 * these tests then follow through a deploy, an edit on disk and an edit in the
 * database.
 */

const ext = process.cwd();
const haveExtent = haveTestExtent();
const notebook: SessionOwner = {
  key: 'file:///packages.ipynb',
  kind: 'notebook',
  label: 'packages.ipynb',
};

let fixture: Fixture | undefined;
let project: string;

beforeAll(async () => {
  if (!haveExtent) return;
  fixture = makeFixture();
  if (!fixture) return;
  createDatabaseWithPython(fixture);
  stageGrail(ext);
  await ensureProcesses();
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'gemdb-packages-'));
});

afterAll(async () => {
  if (!fixture) return;
  logoutAll();
  try {
    await stopNetldi();
  } finally {
    if (isRunning()) await stopStone(true);
    fixture.remove();
    fs.rmSync(project, { recursive: true, force: true });
  }
});

/** See database.test.ts — skipIf is evaluated during collection. */
function canMakeFixture(): boolean {
  const probe = makeFixture();
  if (!probe) return false;
  probe.remove();
  return true;
}

/** The view's read: a fresh view, then the deployed query. */
async function readDeployed(): Promise<DeployedAnswer> {
  await extensionQuery(`System abortTransaction. 'fresh' encodeAsUTF8`);
  const result = parsePythonAnswer(await extensionQuery(oneShotPythonQuery(DEPLOYED_QUERY)));
  expect(result.value.startsWith('Error'), result.value).toBe(false);
  return parseDeployed(result.output);
}

describe.skipIf(!haveExtent || !canMakeFixture())('the Packages view, on a real database', () => {
  it('lists the Rowan projects as gemdb sees them, Grail under Runtime', async () => {
    const projects = parseProjects(await extensionQuery(PROJECTS_QUERY));
    const names = projects.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['Grail', 'Rowan', 'gemstoneBaseImage']));
    const grail = projects.find((p) => p.name === 'Grail');
    expect(grail?.packageNames.length).toBeGreaterThan(0);
    const groups = loadedGroups(projects, []);
    expect(groups[0]?.kind === 'group' && groups[0].label).toBe('Runtime');
    expect(groups.map((g) => g.kind === 'group' && g.label)).toContain('System');
  });

  it('reads what is deployed on the pinned engine and Grail', async () => {
    // The pins (4.0.0.a10, Grail with gemdb.modules) are new enough for both, so anything but ok
    // means the read is broken, not that a dependency is old. Accepting grail-too-old or
    // rowan-too-old here would let CI pass a suite that never read a deployed module.
    const answer = await readDeployed();
    expect(answer.state).toBe('ok');
  });

  it('sees a module deployed from another session, and how it stands against its file', async () => {
    const before = await readDeployed();
    expect(before.state).toBe('ok');
    if (before.state !== 'ok') return; // narrows the type; the expect above already failed
    expect(before.modules.map((m) => m.name)).not.toContain('pkgview_probe');

    const file = path.join(project, 'pkgview_probe.py');
    fs.writeFileSync(file, 'RATE = 3\n\ndef price():\n    return RATE * 12\n');
    const deploy = await runPython(
      `import sys, gemdb\nsys.path.insert(0, ${JSON.stringify(project)})\nimport pkgview_probe\ngemdb.commit()`,
      notebook,
    );
    expect(deploy.value.startsWith('Error'), deploy.value).toBe(false);

    // The extension's session read before that commit: without a fresh view it would not see it.
    const after = await readDeployed();
    expect(after.state).toBe('ok');
    const row =
      after.state === 'ok' ? after.modules.find((m) => m.name === 'pkgview_probe') : undefined;
    expect(row?.path).toBe(file);
    if (!row) return;
    expect(statusOf(row, fs.readFileSync(file, 'utf8'))).toBe('matches');

    fs.writeFileSync(file, 'RATE = 4\n\ndef price():\n    return RATE * 12\n');
    expect(statusOf(row, fs.readFileSync(file, 'utf8'))).toBe('changed');

    const edit = await runPython(
      'import pkgview_probe, gemdb\npkgview_probe.RATE = 5\ngemdb.commit()',
      notebook,
    );
    expect(edit.value.startsWith('Error'), edit.value).toBe(false);
    const edited = await readDeployed();
    const editedRow =
      edited.state === 'ok' ? edited.modules.find((m) => m.name === 'pkgview_probe') : undefined;
    expect(editedRow && statusOf(editedRow, fs.readFileSync(file, 'utf8'))).toBe('edited');
  });
});
