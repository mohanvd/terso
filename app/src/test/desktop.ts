import type { Where } from '../desktop/files';
import type { FilmOpening, FilmOrder, FilmPlaying, FilmSaid } from '../desktop/film';
import type { LibraryIndex, Playlist, ScanReport } from '../desktop/library';

/** The shell, as far as playback can tell. See `page.ts`. */

export const shell = {
  /** What ffprobe says about a file, or null when it cannot read it. */
  probe: null as Record<string, unknown> | null,
  /** False in a broken install, where there is no FFmpeg to ask. */
  ffmpeg: true,
  there: true,
  /** Everything playable beside the file that is opened. */
  folder: [] as string[],
  /** The files that are not there, by path, over what `there` says. */
  where: {} as Record<string, Where>,
  /** Why libmpv will not open the next film, or null when it will. */
  refuses: 'libmpv is not here' as string | null,
  /** What was asked of libmpv, in order. */
  orders: [] as FilmOrder[],
  /** The numbers of the films opened and closed. */
  opened: [] as number[],
  closed: [] as number[],
  /** What the newest film was opened with. */
  opening: null as FilmOpening | null,
  /** Why a picture cannot be saved, or null when it can. */
  noCapture: null as string | null,
};

/** Where a film is, for the shell to say. */
export const PLAYING: FilmPlaying = {
  paused: true,
  time: 0,
  duration: 3600,
  buffered: 0,
  waiting: false,
  ended: false,
  arrivals: 1,
  bars: { left: 0, top: 0, right: 0, bottom: 0 },
};

let hearer: ((said: FilmSaid) => void) | null = null;

/** Something happened to the newest film. */
export const say = (playing: Partial<FilmPlaying> | null, failed: string | null = null): void =>
  hearer?.({ session: shell.opened.at(-1)!, playing: playing && { ...PLAYING, ...playing }, failed });

export const hearFilm = async (handler: (said: FilmSaid) => void) => {
  hearer = handler;
  return () => {
    if (hearer === handler) hearer = null;
  };
};
export const openFilm = async (session: number, film: FilmOpening) => {
  shell.opened.push(session);
  shell.opening = film;
  if (shell.refuses !== null) throw new Error(shell.refuses);
  return { playing: { ...PLAYING, time: film.start }, tracks: [] };
};
export const orderFilm = (_session: number, order: FilmOrder): void => void shell.orders.push(order);
export const captureFilm = async (): Promise<void> => {
  if (shell.noCapture !== null) throw new Error(shell.noCapture);
};
export const placeFilm = (): void => {};
export const closeFilm = (session: number): void => void shell.closed.push(session);

/** What is done when the window is closed, once something asks for it. */
export const closing = { last: null as (() => Promise<void>) | null };
export const onClosing = (last: () => Promise<void>) => {
  closing.last = last;
  return () => {};
};

export const isDesktop = (): boolean => true;
export const probeMedia = async () => shell.probe;
export const mediaEndpoint = async () => (shell.ffmpeg ? { base: '', token: '' } : null);
export const filesWhere = async (paths: string[]): Promise<Where[]> =>
  paths.map((path) => shell.where[path] ?? (shell.there ? 'there' : 'gone'));
export const toPlayableUrl = (path: string): string => path;
/** The address is the place asked for, which is all `fetch` needs to know. */
export const streamUrl = async (_path: string, { start = 0 } = {}): Promise<string> => String(start);

/* What the session asks for besides. No folder has anything else in it. */
export const folderPlaylist = async (): Promise<string[]> => shell.folder;
export const fileFingerprint = async (): Promise<null> => null;
export const fileIsGone = async (): Promise<boolean> => false;
export const playsAll = async (): Promise<Record<string, number>> => ({});
export const playsAdd = async (): Promise<void> => {};
export const playsMove = async (): Promise<void> => {};
export const playsForget = async (): Promise<void> => {};
export const playsClear = async (): Promise<void> => {};

/** What the shell has written down, as it would be read back. */
export const kept = {
  library: { folders: [], kinds: {}, hidden: [], songs: [], videos: [] } as LibraryIndex,
  missing: [] as string[],
  gone: [] as string[],
  playlists: [] as Playlist[],
};
export const libraryIndex = async (): Promise<LibraryIndex> => structuredClone(kept.library);
export const libraryScan = async (): Promise<ScanReport> => {
  const { songs, videos } = kept.library;
  return { songs: songs.length, videos: videos.length, changed: true, missing: kept.missing, gone: kept.gone };
};
export const libraryForget = async (paths: string[]): Promise<void> => {
  const { songs, videos, hidden } = kept.library;
  const stays = ({ path }: { path: string }) => !paths.includes(path);
  kept.library = { ...kept.library, songs: songs.filter(stays), videos: videos.filter(stays), hidden: [...hidden, ...paths] };
};
export const libraryRestore = async (): Promise<void> => void (kept.library.hidden = []);
export const libraryWatch = async (): Promise<boolean> => true;
export const libraryUnwatch = async (): Promise<void> => {};
export const libraryKind = async (): Promise<void> => {};
export const onLibraryScan = () => () => {};
export const playlists = async (): Promise<Playlist[]> => structuredClone(kept.playlists);
export const playlistSet = async (id: string, paths: string[]): Promise<void> => {
  kept.playlists = kept.playlists.map((list) => (list.id === id ? { ...list, paths } : list));
};
const unasked = async (): Promise<never> => {
  throw new Error('no test asks for this');
};
export const pickPlaylist = unasked;
export const pickPlaylistTarget = unasked;
export const playlistCreate = unasked;
export const playlistDelete = unasked;
export const playlistExport = unasked;
export const playlistImport = unasked;
export const playlistRename = unasked;
