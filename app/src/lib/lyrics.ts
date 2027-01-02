/**
 * The words of a song, as lines.
 *
 * Words come as plain text or as LRC, where a line starts with the time it is
 * sung at. Both are written by hand and by a hundred programs, so what is not
 * understood is left out and never shown as if it were sung.
 */

export interface Line {
  /** When it is sung, in seconds. Null for every line of a song with no times. */
  at: number | null;
  /** Empty where nobody sings for a while. */
  text: string;
}

export interface Words {
  timed: boolean;
  lines: Line[];
}

/** `[01:23.45]`, `[1:23]` and `[01:23:45]`, which are all written. */
const TIME = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
/** `[ar:Somebody]`: about the song, and not in it. */
const ABOUT = /^\s*\[([a-z#]+)\s*:([^\]]*)\]\s*$/i;
/** The time of one word inside a line. */
const WORD = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** A silence shorter than this is a breath, and is not drawn. */
const REST = 6;

export function readLyrics(text: string): Words {
  const sung: { at: number; text: string }[] = [];
  const plain: string[] = [];
  let shift = 0;

  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    let rest = raw;
    const times: number[] = [];
    for (let time = TIME.exec(rest); time; time = TIME.exec(rest)) {
      times.push(Number(time[1]) * 60 + Number(time[2]) + Number(`0.${time[3] ?? 0}`));
      rest = rest.slice(time[0].length);
    }
    const line = rest.replace(WORD, '').replace(/\s+/g, ' ').trim();
    if (times.length > 0) {
      for (const at of times) sung.push({ at, text: line });
      continue;
    }
    const about = ABOUT.exec(raw);
    // A positive offset brings the words forward, in milliseconds.
    if (about?.[1]?.toLowerCase() === 'offset') shift = Number(about[2]) / 1000 || 0;
    if (!about) plain.push(line);
  }

  if (!sung.some(({ text: line }) => line)) return { timed: false, lines: verses(plain) };

  sung.sort((a, b) => a.at - b.at);
  const lines: { at: number; text: string }[] = [];
  for (const { at, text: line } of sung) {
    const last = lines.at(-1);
    const from = Math.max(at - shift, 0);
    // Two lines at one time are a line and its translation.
    if (last && last.text && line && Math.abs(last.at - from) < 0.01) last.text += `\n${line}`;
    else if (last || line) lines.push({ at: from, text: line });
  }
  return {
    timed: true,
    lines: lines.filter((line, index) => {
      if (line.text) return true;
      const next = lines[index + 1];
      return next !== undefined && next.text !== '' && next.at - line.at >= REST;
    }),
  };
}

/** Plain words, with one empty line at most between verses and none around them. */
function verses(plain: string[]): Line[] {
  const lines = plain.filter((line, index) => line || plain[index - 1]);
  while (lines.length > 0 && !lines[0]) lines.shift();
  while (lines.length > 0 && !lines.at(-1)) lines.pop();
  return lines.map((text) => ({ at: null, text }));
}

/** Lit a moment early, because the eye has to get there before the voice. */
const LEAD = 0.15;

/** The line being sung, or -1 before the first. */
export function lineAt(lines: readonly Line[], time: number): number {
  let from = 0;
  let to = lines.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if ((lines[middle]!.at ?? 0) <= time + LEAD) from = middle + 1;
    else to = middle;
  }
  return from - 1;
}
