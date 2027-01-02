import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { container, page, until } from '../test/page.ts';

const { kept, shell } = await import('../test/desktop.ts');
const { goingOn } = await import('../lib/home.ts');
const { pathKey } = await import('../lib/identity.ts');
const { forgetFiles } = await import('./forgetting.ts');
const { useHistoryStore } = await import('./historyStore.ts');
const { useLibraryStore } = await import('./libraryStore.ts');
const { useNotices } = await import('./noticeStore.ts');
const { usePlayerStore } = await import('./playerStore.ts');
const { lostOf, usePlaylistStore } = await import('./playlistStore.ts');
const { usePlaysStore } = await import('./playsStore.ts');
const { useSession } = await import('./sessionStore.ts');
const { useSettings } = await import('./settingsStore.ts');
const { lookAgain, useWhereStore } = await import('./whereStore.ts');

const HERE = 'D:\\Films\\Here.mkv';
const GONE = 'D:\\Films\\Gone.mkv';
const AWAY = 'E:\\Films\\Away.mkv';
const SONGS = ['D:\\Music\\1.flac', 'D:\\Music\\2.flac', 'D:\\Music\\3.flac'];

const history = useHistoryStore.getState;
const session = useSession.getState;

const going = () =>
  goingOn(history().entries, useLibraryStore.getState().sorted, 10, useWhereStore.getState().gone).map(
    ({ path }) => path,
  );

beforeEach(async () => {
  session().close();
  history().clear();
  shell.where = {};
  shell.there = true;
  kept.playlists = [];
  kept.library = { folders: [], kinds: {}, hidden: [], songs: [], videos: [] };
  await usePlaylistStore.getState().load();
  useNotices.setState({ notices: [] });
  for (const path of [HERE, GONE, AWAY]) {
    history().open({ kind: 'path', path, name: path });
    history().reach(pathKey(path), 300, 3600);
  }
});

test('a deleted film is not offered again, and one on an unplugged drive is', async () => {
  assert.equal(going().length, 3);
  shell.where = { [GONE]: 'gone', [AWAY]: 'away' };
  await lookAgain();
  assert.deepEqual(going(), [AWAY, HERE]);
  assert.deepEqual([...useWhereStore.getState().away], [pathKey(AWAY)]);
  // Its place is kept, for a file that was only renamed.
  assert.equal(history().entries.length, 3);

  // And a file that is put back is there again.
  shell.where = {};
  await lookAgain();
  assert.equal(going().length, 3);
  assert.equal(useWhereStore.getState().away.size, 0);
});

test('nothing is called gone when the shell cannot say', async () => {
  shell.where = { [GONE]: 'gone' };
  await lookAgain();
  assert.equal(useWhereStore.getState().gone.size, 1);
  shell.there = true;
  shell.where = { [GONE]: 'away' };
  await lookAgain();
  assert.equal(useWhereStore.getState().gone.size, 0);
});

test('a deleted song leaves the queue, and the one playing does not', async () => {
  session().playList(SONGS, 1, 'Album', 'albums:1');
  shell.where = { [SONGS[0]!]: 'gone', [SONGS[1]!]: 'gone', [SONGS[2]!]: 'away' };
  await lookAgain();
  assert.deepEqual(session().queue.items, SONGS.slice(1));
  assert.equal(session().source?.name, '2.flac');
  assert.equal(session().queue.items[session().queue.order[session().queue.cursor]!], SONGS[1]);
});

test('what a playlist names and the library has not got can be seen and removed', async () => {
  kept.playlists = [{ id: 'a', name: 'Road', paths: SONGS } as (typeof kept.playlists)[number]];
  await usePlaylistStore.getState().load();
  const list = () => usePlaylistStore.getState().lists[0]!;
  const library = new Map([[pathKey(SONGS[1]!), {} as never]]);
  assert.deepEqual(lostOf(list(), library), [
    { path: SONGS[0], at: 0 },
    { path: SONGS[2], at: 2 },
  ]);
  await usePlaylistStore.getState().removeAt('a', lostOf(list(), library).map(({ at }) => at));
  assert.deepEqual(list().paths, [SONGS[1]]);
  assert.deepEqual(kept.playlists[0]!.paths, [SONGS[1]]);
});

test('a file taken out of Terso is out of every list', async () => {
  const song = { path: SONGS[0]!, title: 'One', artist: '', album: '' } as (typeof kept.library.songs)[number];
  kept.library = { folders: ['D:\\Music'], kinds: {}, hidden: [], songs: [song], videos: [] };
  kept.playlists = [{ id: 'a', name: 'Road', paths: SONGS } as (typeof kept.playlists)[number]];
  await Promise.all([useLibraryStore.getState().load(), usePlaylistStore.getState().load()]);
  usePlaysStore.setState({ counts: { [pathKey(SONGS[0]!)]: 4, [pathKey(SONGS[1]!)]: 2 } });
  session().playList(SONGS, 1, 'Album', 'albums:1');
  history().open({ kind: 'path', path: SONGS[0]!, name: '1.flac' });

  await forgetFiles([SONGS[0]!]);
  assert.equal(useLibraryStore.getState().songs.length, 0);
  assert.deepEqual(kept.library.hidden, [SONGS[0]]);
  assert.deepEqual(kept.playlists[0]!.paths, SONGS.slice(1));
  assert.deepEqual(session().queue.items, SONGS.slice(1));
  assert.deepEqual(usePlaysStore.getState().counts, { [pathKey(SONGS[1]!)]: 2 });
  assert.equal(history().entries.some(({ path }) => path === SONGS[0]), false);
  // What was playing is another song, and it plays on.
  assert.equal(session().source?.name, '2.flac');
});

/** Open a file that will not play, and wait to be told why. */
async function refusalOf(path: string) {
  useSettings.getState().set({ newEngine: false });
  shell.probe = null;
  page.onFile = (video) => video.refuse(4);
  const name = path.split('\\').at(-1)!;
  session().openPath(path);
  await usePlayerStore.getState().openSource({ kind: 'path', path, name }, container);
  await until('the message', () => usePlayerStore.getState().error !== null);
  return usePlayerStore.getState();
}

test('a missing file says whether it is gone or only not connected', async () => {
  shell.where = { [GONE]: 'gone', [AWAY]: 'away' };
  const gone = await refusalOf(GONE);
  assert.equal(gone.lost, 'gone');
  assert.match(gone.error!, /moved, renamed, or deleted/);
  const away = await refusalOf(AWAY);
  assert.equal(away.lost, 'away');
  assert.match(away.error!, /not connected/);
  // One that is there and will not play has something else wrong with it.
  assert.equal((await refusalOf(HERE)).lost, null);
});

test('removing the file that would not open closes the player', async () => {
  shell.where = { [GONE]: 'gone' };
  await refusalOf(GONE);
  await forgetFiles([GONE]);
  assert.equal(session().source, null);
  assert.equal(history().entries.some(({ path }) => path === GONE), false);
});

test('a song that is gone is said to be, with a way to remove it', async () => {
  shell.where = { [SONGS[0]!]: 'gone' };
  await refusalOf(SONGS[0]!);
  session().failed();
  const notice = useNotices.getState().notices.at(-1)!;
  assert.match(notice.message, /no longer where it was/);
  assert.equal(notice.action?.label, 'Remove from Terso');
  notice.action!.run();
  await until('it to be forgotten', () => !history().entries.some(({ path }) => path === SONGS[0]));
});
