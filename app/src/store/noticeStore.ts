import { create } from 'zustand';

/** A sentence about something that just happened. It leaves by itself. */
export interface Notice {
  id: number;
  message: string;
  action?: NoticeAction | undefined;
}

/** What can be done about it, as one button. */
export interface NoticeAction {
  label: string;
  run: () => void;
}

const LASTS_MS = 3200;
/** Long enough to read, decide and reach. */
const LASTS_WITH_ACTION_MS = 9000;
/** A whole album that will not play is not twelve sentences. */
const MOST = 3;

interface NoticeState {
  notices: Notice[];
}

export const useNotices = create<NoticeState>(() => ({ notices: [] }));

let last = 0;

export function notify(message: string, action?: NoticeAction): void {
  const id = (last += 1);
  // The same sentence twice in a row is one sentence.
  useNotices.setState(({ notices }) => ({
    notices: [...notices.filter((notice) => notice.message !== message), { id, message, action }].slice(-MOST),
  }));
  window.setTimeout(() => dismiss(id), action ? LASTS_WITH_ACTION_MS : LASTS_MS);
}

export const dismiss = (id: number): void =>
  useNotices.setState(({ notices }) => ({ notices: notices.filter((n) => n.id !== id) }));

/** What to say about something that was thrown, from here or from the shell. */
export const reasonOf = (err: unknown): string => {
  const said = err instanceof Error ? err.message : String(err);
  return said ? said[0]!.toUpperCase() + said.slice(1) : 'Something went wrong.';
};
