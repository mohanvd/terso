import { create } from 'zustand';
import { playsAdd, playsAll, playsClear, playsForget, playsMove } from '@/desktop';

interface PlaysState {
  /** By `pathKey`. A song that is not here has not been played. */
  counts: Readonly<Record<string, number>>;
  load: () => Promise<void>;
  add: (key: string) => void;
  /** A file was renamed or moved. */
  move: (from: string, to: string) => void;
  /** These were taken out of Terso. */
  forget: (keys: ReadonlySet<string>) => void;
  clear: () => void;
}

/** How many times each song has been played. The shell keeps the record. */
export const usePlaysStore = create<PlaysState>((set, get) => {
  /** Shown at once. A count that could not be written is not worth a message. */
  const change = (counts: Record<string, number>, written: Promise<void>) => {
    set({ counts });
    written.catch((err: unknown) => console.warn('Could not keep the play counts:', err));
  };
  return {
    counts: {},
    load: async () => set({ counts: await playsAll() }),
    add: (key) => change({ ...get().counts, [key]: (get().counts[key] ?? 0) + 1 }, playsAdd(key)),
    move: (from, to) => {
      const { [from]: count, ...counts } = get().counts;
      if (count) change({ ...counts, [to]: (counts[to] ?? 0) + count }, playsMove(from, to));
    },
    forget: (keys) => {
      const counts = Object.entries(get().counts);
      const left = counts.filter(([key]) => !keys.has(key));
      if (left.length < counts.length) change(Object.fromEntries(left), playsForget([...keys]));
    },
    clear: () => change({}, playsClear()),
  };
});
