import { forgetBookmarks } from '@/utils/db';
import { pathKey } from '@/lib/identity';
import { useHistoryStore } from './historyStore';
import { useLibraryStore } from './libraryStore';
import { notify, reasonOf } from './noticeStore';
import { usePlayerStore } from './playerStore';
import { usePlaylistStore } from './playlistStore';
import { usePlaysStore } from './playsStore';
import { useSession } from './sessionStore';

/**
 * Take files out of Terso, everywhere it remembers them.
 *
 * One place for all of it. Each list used to have its own way out or none, and
 * a file taken out of one was still in the next. Only what Terso keeps about
 * them goes: nothing here can touch a file.
 */
export async function forgetFiles(paths: readonly string[]): Promise<void> {
  const keys = new Set(paths.map(pathKey));
  const session = useSession.getState();
  const { source } = session;
  session.drop(keys);
  // One that is playing plays on. One that would not has nothing left to say.
  if (source?.kind === 'path' && keys.has(pathKey(source.path)) && usePlayerStore.getState().error) {
    session.close();
  }
  useHistoryStore.getState().remove(...keys);
  usePlaysStore.getState().forget(keys);
  try {
    await Promise.all([
      useLibraryStore.getState().forget([...paths]),
      usePlaylistStore.getState().forget(keys),
      forgetBookmarks([...keys]),
    ]);
  } catch (err) {
    notify(reasonOf(err));
  }
}
