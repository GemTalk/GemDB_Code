import { describe, expect, it } from 'vitest';
import { isInstalling, onDidChangeInstalls, whileInstalling } from '../installs';

/**
 * What GemDB is installing into the database right now, for the views that
 * show it: an install is under way from the moment it starts until it settles,
 * whichever way it goes, and each edge is announced once.
 */
describe('installs', () => {
  it('is installing for exactly as long as the work runs, and says so at each edge', async () => {
    const seen: boolean[] = [];
    const listener = onDidChangeInstalls(() => seen.push(isInstalling('mcp')));
    let finish = (): void => {};
    const work = whileInstalling(
      'mcp',
      () =>
        new Promise<string>((resolve) => {
          finish = () => resolve('done');
        }),
    );
    expect(isInstalling('mcp')).toBe(true);
    expect(isInstalling('grail')).toBe(false);
    finish();
    expect(await work).toBe('done');
    expect(isInstalling('mcp')).toBe(false);
    expect(seen).toEqual([true, false]);
    listener.dispose();
  });

  it('ends the install when the work fails, and passes the failure on', async () => {
    const seen: boolean[] = [];
    const listener = onDidChangeInstalls(() => seen.push(isInstalling('grail')));
    await expect(
      whileInstalling('grail', () => Promise.reject(new Error('installer exited 1'))),
    ).rejects.toThrow('installer exited 1');
    expect(isInstalling('grail')).toBe(false);
    expect(seen).toEqual([true, false]);
    listener.dispose();
  });
});
