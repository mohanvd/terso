import * as React from 'react';
import { SidePanel, type SidePanelProps } from '@/components/frame/SidePanel';
import { ActionButton } from '@/components/settings/controls';
import { Icon } from '@/components/ui/icons';
import type { MediaSourceInput } from '@/engine/types';
import { useNowPlaying } from '@/features/playback/useNowPlaying';
import { useLyrics } from '@/features/useLyrics';
import type { Song } from '@/lib/library';
import { lineAt, type Line } from '@/lib/lyrics';
import { cn } from '@/lib/utils';
import { usePlayerActions, usePlayerStore } from '@/store/playerStore';
import { useSettings } from '@/store/settingsStore';

const FROM = {
  file: 'From the song’s own file',
  beside: 'From the .lrc file beside the song',
  online: 'Lyrics from LRCLIB',
} as const;

/** The words, in the panel beside the page. */
export function LyricsPanel({ source, ...panel }: SidePanelProps & { source: MediaSourceInput }) {
  const song = useNowPlaying(source, true);
  return (
    <SidePanel title="Lyrics" {...panel}>
      <Lyrics path={source.kind === 'path' ? source.path : null} song={song} />
    </SidePanel>
  );
}

/**
 * The words of what is playing.
 *
 * Where they have times, the line being sung is lit and stays in the middle,
 * and pressing any other goes to it. Without times they are only words.
 */
export function Lyrics({
  path,
  song,
  large = false,
  className,
}: {
  path: string | null;
  song: Song | null;
  /** Where what is playing fills the window. */
  large?: boolean;
  className?: string;
}) {
  const { lyrics, again } = useLyrics(path, song);
  const allow = () => useSettings.getState().set({ lyricsOnline: true });
  const note = (title: string, rest?: React.ReactNode) => (
    <Note large={large} title={title}>
      {rest}
    </Note>
  );

  return (
    <div className={cn('relative min-h-0 flex-1', className)}>
      {lyrics.state === 'words' ? (
        <Sheet key={path} lines={lyrics.words.lines} timed={lyrics.words.timed} from={FROM[lyrics.from]} large={large} />
      ) : lyrics.state === 'instrumental' ? (
        note('Nobody sings in this one')
      ) : lyrics.state === 'none' ? (
        note('No lyrics for this song')
      ) : lyrics.state === 'ask' ? (
        note(
          'No lyrics in this file',
          <>
            <p>
              Tape can look on LRCLIB, a free collection on the internet. It sends the song’s title, artist and length.
            </p>
            <ActionButton tone="accent" onClick={allow}>
              Find lyrics online
            </ActionButton>
          </>,
        )
      ) : lyrics.state === 'failed' ? (
        note(
          lyrics.reason,
          <ActionButton onClick={again}>Try again</ActionButton>,
        )
      ) : null}
    </div>
  );
}

function Note({ title, large, children }: { title: string; large: boolean; children?: React.ReactNode }) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-start gap-3 text-fg-soft animate-in fade-in-0 duration-[360ms]',
        large ? 'h-full max-w-[42ch] justify-center text-[15px]' : 'px-5',
      )}
    >
      <p className={cn('text-fg', large && 'font-display text-[clamp(20px,2.4cqw,34px)] leading-tight font-semibold')}>
        {title}
      </p>
      {children}
    </div>
  );
}

/** Hebrew, Arabic and the scripts beside them. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc]/;

/** How far down the window the line being sung is kept. */
const PLACE = 0.4;

function Sheet({ lines, timed, from, large }: { lines: Line[]; timed: boolean; from: string; large: boolean }) {
  const { seek } = usePlayerActions();
  const now = usePlayerStore((state) => (timed ? lineAt(lines, state.currentTime) : -1));
  /* Somebody who scrolls is reading something else, and is left there until
     they ask to come back. */
  const [away, setAway] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const placed = React.useRef(false);

  const place = React.useCallback(
    (instant: boolean) => {
      const sheet = box.current;
      const line = sheet?.querySelector<HTMLElement>(`[data-line="${Math.max(now, 0)}"]`);
      if (!sheet || !line) return;
      sheet.scrollTo({
        top: line.offsetTop + line.offsetHeight / 2 - sheet.clientHeight * PLACE,
        ...(instant && { behavior: 'instant' }),
      });
    },
    [now],
  );
  React.useLayoutEffect(() => {
    if (!timed || away) return;
    place(!placed.current);
    placed.current = true;
  }, [timed, away, place]);
  React.useEffect(() => {
    if (!timed || away || !box.current) return undefined;
    const resized = new ResizeObserver(() => place(true));
    resized.observe(box.current);
    return () => resized.disconnect();
    // Only the size: a new line moves by itself, and smoothly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timed, away]);

  const leave = () => timed && setAway(true);
  const text = cn(
    'block w-full text-start font-semibold whitespace-pre-line',
    large
      ? 'py-[0.3em] font-display text-[clamp(20px,3.2cqw,46px)] leading-[1.25] tracking-[-0.01em]'
      : 'rounded-[6px] px-2 py-[5px] text-[15px] leading-[1.4]',
  );
  // A rest has no letters to go by, so it goes to the side the song is on.
  const rest = lines.some((line) => RIGHT_TO_LEFT.test(line.text)) ? 'rtl' : 'ltr';
  // Faded whole. A faded colour shows through itself where Arabic letters join.
  const dim = large ? 'text-fg opacity-40 hover:opacity-80' : 'text-fg-muted hover:text-fg';

  return (
    <>
      <div
        ref={box}
        onWheel={leave}
        onTouchMove={leave}
        // The scrollbar is the only part of it that is not a line.
        onPointerDown={(event) => event.target === box.current && leave()}
        className={cn(
          'relative h-full overflow-y-auto scroll-smooth animate-in fade-in-0 duration-[360ms]',
          large
            ? '[mask-image:linear-gradient(transparent,black_16%,black_80%,transparent)] [scrollbar-width:none]'
            : 'px-3 pb-6 [scrollbar-gutter:stable]',
        )}
      >
        {/* Room for the first line and the last to reach their place. */}
        {large && <div className={timed ? 'h-[38cqh]' : 'h-[14cqh]'} aria-hidden />}
        {lines.map((line, index) =>
          timed ? (
            <button
              key={index}
              type="button"
              dir={line.text ? 'auto' : rest}
              data-line={index}
              aria-current={index === now || undefined}
              aria-label={line.text ? undefined : 'Instrumental'}
              tabIndex={index === Math.max(now, 0) ? 0 : -1}
              onClick={() => {
                seek(line.at ?? 0);
                setAway(false);
              }}
              className={cn(text, 'transition-[color,opacity] duration-[240ms]', index === now ? 'text-live' : dim)}
            >
              {line.text || <Icon name="music" size="1.1em" className="inline" />}
            </button>
          ) : (
            <p key={index} dir="auto" className={cn(text, 'text-fg select-text', large && 'text-[clamp(17px,2.1cqw,30px)]', !line.text && 'h-[1em]')}>
              {line.text}
            </p>
          ),
        )}
        <p className={cn('pt-5 text-[12px] text-fg-muted', !large && 'px-2', rest === 'rtl' && 'text-right')}>{from}</p>
        {timed && <div className={large ? 'h-[50cqh]' : 'h-[40%]'} aria-hidden />}
      </div>
      {away && (
        <button
          type="button"
          onClick={() => setAway(false)}
          className={cn(
            'absolute bottom-4 flex h-9 items-center gap-2 rounded-full bg-accent px-4 font-semibold text-accent-fg shadow-[var(--cd-lift-4)] hover:bg-accent-hover animate-in fade-in-0 duration-[120ms]',
            large ? 'left-0' : 'left-1/2 -translate-x-1/2',
          )}
        >
          Back to the song
        </button>
      )}
    </>
  );
}
