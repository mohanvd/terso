import * as React from 'react';
import { MARK } from './mark-paths';

/**
 * The Tape mark, drawn in place.
 *
 * A cassette: a rounded block with two holes in it, one a reel and the other a
 * play triangle. The paths are written by `npm run brand` from the logo files
 * that `brand/source/artwork.py` draws, into `./mark-paths.ts`.
 *
 * Inline rather than an <img>, so it takes the colour of the text
 * it sits in and costs no request. `small` is the cut for 32px and under, whose
 * holes are opened up so they do not close into the block.
 */

export interface MarkProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
  /** The drawing for small sizes. Chosen by size when unset. */
  cut?: 'full' | 'small';
  /** Read aloud as "Tape". Off by default: the mark usually sits beside the name. */
  label?: boolean;
}

export function Mark({ size = 24, cut, label = false, ...props }: MarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role={label ? 'img' : undefined}
      aria-label={label ? 'Tape' : undefined}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <path d={MARK[cut ?? (size <= 32 ? 'small' : 'full')]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
