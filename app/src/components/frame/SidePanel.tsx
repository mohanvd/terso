import type * as React from 'react';
import { cn } from '@/lib/utils';
import { WindowButtons } from './WindowButtons';

export interface SidePanelProps {
  docked: boolean;
  /** The window's buttons. Full screen has none. */
  buttons?: boolean;
  onClose: () => void;
  className?: string;
}

/**
 * The panel down the right of the window.
 *
 * Beside the page where there is room, and then it reaches the top corner and
 * holds the window's buttons. In a narrow window it lies over the page.
 */
export function SidePanel({
  title,
  action,
  docked,
  buttons = docked,
  onClose,
  className,
  children,
}: SidePanelProps & {
  title: string;
  /** Beside the title. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <aside
      aria-label={title}
      onKeyDown={(event) => {
        if (docked || event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'flex w-[var(--cd-queue)] shrink-0 flex-col bg-live-panel transition-colors duration-[360ms] select-none',
        !docked && 'absolute top-[var(--cd-titlebar)] right-2 bottom-2 z-30 max-w-[calc(100%-16px)] rounded-[10px] shadow-[var(--cd-lift-4)]',
        className,
      )}
    >
      <div className="flex h-[var(--cd-titlebar)] shrink-0 items-center" data-tauri-drag-region={docked || undefined}>
        <h2 className="pointer-events-none pl-5 text-[13px] font-semibold text-fg">{title}</h2>
        {action}
        {docked && buttons && <WindowButtons className="ml-auto" />}
      </div>
      {children}
    </aside>
  );
}
