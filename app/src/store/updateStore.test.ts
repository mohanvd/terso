import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { until } from '../test/page.ts';
import { closing } from '../test/desktop.ts';

/** What was asked of the updater, and what it says back. */
const asked: [command: string, args: Record<string, unknown>][] = [];
let newer = true;
let refuses = false;
let left = 0;

Object.assign(globalThis, {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    invoke: async (command: string, args: Record<string, unknown>) => {
      asked.push([command, args]);
      if (command === 'plugin:updater|check') return newer ? { rid: 1, currentVersion: '1.0.0', version: '1.1.0' } : null;
      if (command === 'plugin:updater|download') return 2;
      if (command === 'plugin:updater|install' && refuses) throw new Error('the installer would not start');
      return null;
    },
  },
  dispatchEvent: (event: Event) => {
    if (event.type === 'pagehide') left = asked.length;
    return true;
  },
});

const { useUpdates } = await import('./updateStore.ts');
const { useNotices } = await import('./noticeStore.ts');
const installs = () => asked.filter(([command]) => command === 'plugin:updater|install').map(([, args]) => args);

beforeEach(() => {
  asked.length = 0;
  closing.last = null;
  newer = true;
  refuses = false;
  left = 0;
  useUpdates.setState({ status: 'idle', version: '', error: '' });
});

test('nothing is done on closing when there is no update', async () => {
  newer = false;
  await useUpdates.getState().check();
  assert.equal(useUpdates.getState().status, 'idle');
  assert.equal(closing.last, null);
});

test('an update is fetched, and not installed until Terso is closed', async () => {
  await useUpdates.getState().check();
  assert.equal(useUpdates.getState().status, 'ready');
  assert.equal(useUpdates.getState().version, '1.1.0');
  assert.deepEqual(installs(), []);

  await closing.last!();
  assert.equal(installs().length, 1);
  assert.equal(installs()[0]!.restartAfterInstall, false);
  assert.ok(left > 0 && left < asked.length, 'places are saved before the installer ends the process');
});

test('asked for now, it starts Terso again', async () => {
  await useUpdates.getState().check();
  await useUpdates.getState().install();
  assert.equal(installs().length, 1);
  assert.equal(installs()[0]!.restartAfterInstall, true);
});

test('asked for twice, it is installed once', async () => {
  await useUpdates.getState().check();
  await Promise.all([useUpdates.getState().install(), closing.last!()]);
  assert.equal(installs().length, 1);
});

test('an installer that will not start is said in Settings', async () => {
  refuses = true;
  await useUpdates.getState().check();
  await useUpdates.getState().install();
  await until('the reason', () => useUpdates.getState().status === 'error');
  assert.match(useUpdates.getState().error, /would not start/);
  assert.match(useNotices.getState().notices.at(-1)!.message, /could not be installed/);
});
