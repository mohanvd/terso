import * as React from 'react';
import { useViewStore, type Panel } from '@/store/viewStore';

/** Follow a media query. */
export function useMedia(query: string): boolean {
  const list = React.useMemo(() => window.matchMedia(query), [query]);
  return React.useSyncExternalStore(
    (changed) => {
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    () => list.matches,
  );
}

/** Too narrow for the sidebar's words. It becomes a strip of icons. */
export const useNarrow = (): boolean => useMedia('(max-width: 899px)');

/** Wide enough for a panel beside the page. */
const ROOM_FOR_PANEL = '(min-width: 1180px)';
export const useRoomForPanel = (): boolean => useMedia(ROOM_FOR_PANEL);

/** What the panel shows, whichever way this window shows it. */
export function usePanel(): Panel | null {
  const room = useRoomForPanel();
  return useViewStore((state) => (room ? state.panel : state.panelOver));
}

/** Show this in the panel, or put the panel away if it is there already. */
export function togglePanel(which: Panel): void {
  const { panel, panelOver, setPanel, setPanelOver } = useViewStore.getState();
  if (window.matchMedia(ROOM_FOR_PANEL).matches) setPanel(panel === which ? null : which);
  else setPanelOver(panelOver === which ? null : which);
}
