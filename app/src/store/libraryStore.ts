import { create } from 'zustand';
import {
  libraryForget,
  libraryIndex,
  libraryKind,
  libraryRestore,
  libraryScan,
  libraryUnwatch,
  libraryWatch,
  onLibraryScan,
  type LibraryIndex,
  type ScanProgress,
} from '@/desktop';
import { pathKey } from '@/lib/identity';
import { sortOut, type Kind, type Sorted } from '@/lib/kinds';
import {
  albumsOf,
  artistsOf,
  type Album,
  type Artist,
  type Song,
} from '@/lib/library';
import type { Video } from '@/lib/videos';

/**
 * The library, as the page draws it.
 *
 * The shell keeps the record; this is a copy, grouped once when it arrives
 * instead of on every render.
 */
interface Shape extends LibraryIndex {
  albums: Album[];
  artists: Artist[];
  /** Which page each film belongs on, and what every folder is for. */
  sorted: Sorted;
  songAt: ReadonlyMap<string, Song>;
  videoAt: ReadonlyMap<string, Video>;
}

interface LibraryState extends Shape {
  /** False until the first read is back: an unread library is not an empty one. */
  loaded: boolean;
  /** A scan somebody is waiting for. The quiet ones at startup do not set it. */
  scanning: boolean;
  progress: ScanProgress | null;
  /** Watched folders that could not be read last time. What was in them is kept. */
  missing: string[];
  /** Watched folders that were deleted or moved. */
  gone: string[];

  load: () => Promise<void>;
  /** Look at the folders again. `quietly` is for the scans nobody asked for. */
  scan: (how?: { quietly?: boolean }) => Promise<void>;
  addFolder: (folder: string) => Promise<boolean>;
  removeFolder: (folder: string) => Promise<void>;
  /** Take files out and keep them out. The files themselves are not touched. */
  forget: (paths: string[]) => Promise<void>;
  /** Bring back everything that was taken out by hand. */
  restore: () => Promise<void>;
  /** Say what a folder holds, over what was worked out from its contents. */
  setKind: (folder: string, kind: Kind) => Promise<void>;
}

function shape({ folders, kinds, hidden, songs, videos }: LibraryIndex): Shape {
  const albums = albumsOf(songs, folders);
  return {
    folders,
    kinds,
    hidden,
    songs,
    videos,
    albums,
    artists: artistsOf(albums),
    sorted: sortOut(folders, kinds, videos, songs),
    songAt: new Map(songs.map((song) => [pathKey(song.path), song])),
    videoAt: new Map(videos.map((video) => [pathKey(video.path), video])),
  };
}

export const useLibraryStore = create<LibraryState>((set, get) => {
  let running: Promise<void> | null = null;

  return {
    ...shape({ folders: [], kinds: {}, hidden: [], songs: [], videos: [] }),
    loaded: false,
    scanning: false,
    progress: null,
    missing: [],
    gone: [],

    load: async () => set({ ...shape(await libraryIndex()), loaded: true }),

    scan: async ({ quietly = false } = {}) => {
      if (!quietly) set({ scanning: true });
      // One at a time. Asking during a scan waits for that one and looks again
      // after it, because the folder just added was not in it.
      if (running) {
        await running;
        if (quietly) return;
      }
      const stop = onLibraryScan((progress) => set({ progress }));
      running = (async () => {
        try {
          const { changed, missing, gone } = await libraryScan();
          set({ missing, gone });
          if (changed || !get().loaded) await get().load();
        } finally {
          stop();
          running = null;
          set({ scanning: false, progress: null });
        }
      })();
      await running;
    },

    addFolder: async (folder) => {
      const added = await libraryWatch(folder);
      if (!added) return false;
      set({ folders: (await libraryIndex()).folders });
      await get().scan();
      return true;
    },

    removeFolder: async (folder) => {
      await libraryUnwatch(folder);
      await get().load();
    },

    forget: async (paths) => {
      await libraryForget(paths);
      await get().load();
    },

    restore: async () => {
      await libraryRestore();
      await get().load();
      await get().scan();
    },

    setKind: async (folder, kind) => {
      await libraryKind(folder, kind);
      await get().load();
    },
  };
});

/** The library's record of a track, however its path happens to be written. */
export const songAt = (path: string): Song | undefined =>
  useLibraryStore.getState().songAt.get(pathKey(path));
