import * as React from 'react';
import { lyricsHere, lyricsOnline, toPlayableUrl } from '@/desktop';
import type { Song } from '@/lib/library';
import { readLyrics, type Words } from '@/lib/lyrics';
import { reasonOf } from '@/store/noticeStore';
import { useSettings } from '@/store/settingsStore';
import { decodeSubtitle } from '@/utils/subtitles';

/** Skipping through an album should not ask about every song passed. */
const SETTLED_MS = 350;

export type Lyrics =
  | { state: 'reading' }
  | { state: 'words'; words: Words; from: 'file' | 'beside' | 'online' }
  | { state: 'instrumental' }
  | { state: 'none' }
  /** Nothing on this computer, and nobody has said LRCLIB may be asked. */
  | { state: 'ask' }
  | { state: 'failed'; reason: string };

const READING: Lyrics = { state: 'reading' };

const KEPT = 50;
/** What was found, for going back to a song. What failed is not kept. */
const known = new Map<string, Lyrics>();

async function wordsIn(path: string): Promise<Lyrics & { state: 'words' } | null> {
  const { inside, beside } = await lyricsHere(path);
  const own: (Lyrics & { state: 'words' })[] = [];
  if (inside) own.push({ state: 'words', words: readLyrics(inside), from: 'file' });
  if (beside) {
    const text = await fetch(toPlayableUrl(beside))
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(response.statusText))))
      .then((bytes) => decodeSubtitle(bytes).text)
      .catch(() => '');
    own.push({ state: 'words', words: readLyrics(text), from: 'beside' });
  }
  const sung = own.filter(({ words }) => words.lines.length > 0);
  return sung.find(({ words }) => words.timed) ?? sung[0] ?? null;
}

/**
 * The words of a song: its own first, and LRCLIB's where that is allowed.
 *
 * Words without times are the last resort, whoever has them, so a file's own
 * give way to LRCLIB's when only those say when each line is sung.
 */
async function find(path: string, song: Song | null, online: boolean): Promise<Lyrics> {
  const own = await wordsIn(path);
  if (own?.words.timed) return own;
  if (!song?.artist || song.duration <= 0) return own ?? { state: 'none' };
  try {
    const { title, artist, duration } = song;
    const found = await lyricsOnline({ title, artist, duration }, online);
    if (found?.instrumental) return own ?? { state: 'instrumental' };
    const words = found && readLyrics(found.text);
    if (words && words.lines.length > 0 && (words.timed || !own)) return { state: 'words', words, from: 'online' };
  } catch (err) {
    return own ?? { state: 'failed', reason: reasonOf(err) };
  }
  return own ?? { state: online ? 'none' : 'ask' };
}

/** The words of what is playing, looked for only while something shows them. */
export function useLyrics(path: string | null, song: Song | null): { lyrics: Lyrics; again: () => void } {
  const online = useSettings((state) => state.lyricsOnline);
  const key = `${path}\n${song?.title}\n${song?.artist}\n${song?.duration}\n${online}`;
  const [found, setFound] = React.useState<{ key: string; lyrics: Lyrics } | null>(null);
  const [tries, setTries] = React.useState(0);

  React.useEffect(() => {
    if (!path || known.has(key)) return undefined;
    let live = true;
    const timer = window.setTimeout(() => {
      void find(path, song, online).then((lyrics) => {
        if (lyrics.state !== 'failed') known.set(key, lyrics);
        if (known.size > KEPT) known.delete(known.keys().next().value!);
        if (live) setFound({ key, lyrics });
      });
    }, SETTLED_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // `key` is everything about the song that the search uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries]);

  const again = React.useCallback(() => {
    setFound(null);
    setTries((count) => count + 1);
  }, []);
  return { lyrics: known.get(key) ?? (found?.key === key ? found.lyrics : READING), again };
}
