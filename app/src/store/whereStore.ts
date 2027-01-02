import * as React from 'react';
import { create } from 'zustand';
import { filesWhere } from '@/desktop';
import { pathKey } from '@/lib/identity';
import { finder } from '@/lib/kinds';
import { useHistoryStore } from './historyStore';
import { useLibraryStore } from './libraryStore';
import { usePlaylistStore } from './playlistStore';
import { useSession } from './sessionStore';

/**
 * Which of the files Terso remembers can still be opened.
 *
 * The library is checked by scanning its folders. The history, the playlists
 * and the queue name files that may be in none of them, and used to be believed
 * for good: a film deleted halfway through was offered on Home ever after.
 *
 * Nothing is forgotten here. A file that is gone may only have been renamed,
 * and its place is found again by its fingerprint when it is next opened.
 */
interface WhereState {
  /** Deleted, or moved. By `pathKey`. */
  gone: ReadonlySet<string>;
  /** On a drive or a server that is not connected. */
  away: ReadonlySet<string>;
}

export const useWhereStore = create<WhereState>(() => ({ gone: new Set(), away: new Set() }));

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

/** Ask the disk about these, and keep what it says. */
export async function lookFor(paths: readonly string[]): Promise<void> {
  const asked = [...new Map(paths.map((path) => [pathKey(path), path]))];
  if (asked.length === 0) return;
  const found = await filesWhere(asked.map(([, path]) => path));
  const before = useWhereStore.getState();
  const gone = new Set(before.gone);
  const away = new Set(before.away);
  asked.forEach(([key], at) => {
    gone.delete(key);
    away.delete(key);
    if (found[at] === 'gone') gone.add(key);
    else if (found[at] === 'away') away.add(key);
  });
  if (!same(gone, before.gone) || !same(away, before.away)) useWhereStore.setState({ gone, away });
}

/** Ask about everything that is remembered by its path alone. */
async function lookAround(): Promise<void> {
  await lookFor([
    ...useHistoryStore.getState().entries.flatMap((entry) => entry.path ?? []),
    ...usePlaylistStore.getState().lists.flatMap((list) => list.paths),
    ...useSession.getState().queue.items,
  ]);
  // A queue is only ever what plays next, and these will not.
  useSession.getState().drop(useWhereStore.getState().gone);
}

/** Look at the watched folders and at everything else that is remembered. */
export async function lookAgain(): Promise<void> {
  const { folders, scan } = useLibraryStore.getState();
  const scanned = folders.length > 0 ? scan({ quietly: true }) : Promise.resolve();
  await Promise.all([
    scanned.catch((err: unknown) => console.warn('Quiet scan:', err)),
    lookAround(),
  ]);
}

const REST_MS = 2_000;
/** A look may take up this share of the time, and no more. */
const SHARE = 1 / 20;

/**
 * Keep what is shown true without being asked.
 *
 * The disk is looked at when Terso starts and when it is come back to, which is
 * when something could have been added or deleted. Unchanged files are not read
 * again, so an ordinary look costs a walk of the folders. The wait between two
 * grows with how long that takes: a file deleted a moment ago in Explorer is
 * gone on coming back, and a slow disk is not walked all day.
 */
export function followDisk(): () => void {
  let after = 0;
  let looking = false;
  const look = async () => {
    if (looking || Date.now() < after) return;
    looking = true;
    const began = Date.now();
    try {
      await lookAgain();
    } finally {
      after = Date.now() + Math.max(REST_MS, (Date.now() - began) / SHARE);
      looking = false;
    }
  };
  const onFocus = () => void look();
  void Promise.all([useLibraryStore.getState().load(), usePlaylistStore.getState().load()]).then(look);
  window.addEventListener('focus', onFocus);
  return () => window.removeEventListener('focus', onFocus);
}

/** Tells whether a file is on something that is not connected, in the library or out of it. */
export function useIsAway(): (path: string | null) => boolean {
  const missing = useLibraryStore((state) => state.missing);
  const away = useWhereStore((state) => state.away);
  return React.useMemo(() => {
    const find = finder(missing);
    return (path) => path !== null && (away.has(pathKey(path)) || find(path) !== null);
  }, [missing, away]);
}
