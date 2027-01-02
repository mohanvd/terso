import { create } from 'zustand';
import type { Update } from '@tauri-apps/plugin-updater';
import { isDesktop, onClosing } from '@/desktop';
import { notify } from '@/store/noticeStore';
import { useSession } from '@/store/sessionStore';

export type UpdateStatus = 'idle' | 'checking' | 'downloading' | 'ready' | 'error';

interface UpdateState {
  status: UpdateStatus;
  version: string;
  /** From 0 to 1, or null when the size is not known, which is not the same as 0. */
  progress: number | null;
  error: string;
  /** Look for a newer version and fetch it. */
  check: () => Promise<void>;
  /** Put the fetched version in place now, and start again in it. */
  install: () => Promise<void>;
}

/**
 * Updates: fetched quietly, installed when Terso is closed, or sooner if asked.
 *
 * A failure is kept where Settings can show it. A channel that has been dead
 * for months looks exactly like one with nothing to deliver otherwise.
 */
export const useUpdates = create<UpdateState>((set, get) => {
  let staged: Update | null = null;
  let installing = false;

  const fail = (what: string, err: unknown) => {
    console.warn(`${what}:`, err);
    set({ status: 'error', error: err instanceof Error ? err.message : String(err) });
  };

  /**
   * Hand over to the installer, which ends this process.
   *
   * The process ends at once, and not the way a page is usually left, so what
   * is saved on the way out is saved first.
   */
  const handOver = async (restart: boolean) => {
    if (!staged || installing) return;
    installing = true;
    try {
      window.dispatchEvent(new Event('pagehide'));
      await staged.install({ restartAfterInstall: restart });
    } finally {
      installing = false;
    }
  };

  return {
    status: 'idle',
    version: '',
    progress: null,
    error: '',

    check: async () => {
      if (!isDesktop() || !['idle', 'error'].includes(get().status)) return;
      set({ status: 'checking', error: '' });
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check();
        if (!update) {
          set({ status: 'idle' });
          return;
        }
        set({ status: 'downloading', version: update.version, progress: 0 });

        let done = 0;
        let total = 0;
        await update.download((event) => {
          if (event.event === 'Started') {
            total = event.data.contentLength ?? 0;
            if (total <= 0) set({ progress: null });
          } else if (event.event === 'Progress' && total > 0) {
            done += event.data.chunkLength;
            set({ progress: Math.min(1, done / total) });
          }
        });
        staged = update;
        set({ status: 'ready' });
        // Not started again: whoever closed it is done with it.
        onClosing(() => handOver(false));
      } catch (err) {
        fail('Update check failed', err);
      }
    },

    install: async () => {
      if (!staged || installing) return;
      try {
        await handOver(true);
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      } catch (err) {
        fail('Update install failed', err);
        notify('The update could not be installed. Settings says why.');
        // What was playing was let go of on the way out.
        useSession.getState().close();
      }
    },
  };
});
