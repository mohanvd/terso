/*
 * The tape that runs down the page.
 *
 * It leaves the cassette at the top, passes behind each window and winds onto
 * the reel beside Install. It only ever crosses the gaps between sections, so
 * it never runs under anything to be read. Where the page is one column there
 * are no such gaps, and there is no tape. See `.tape` in base.css.
 */

const svg = document.querySelector<SVGSVGElement>('.tape')!;
const path = svg.querySelector('path')!;
const page = document.querySelector<HTMLElement>('.page')!;
const reel = document.querySelector<SVGSVGElement>('.reel')!;
const hub = reel.querySelector('g')!;
const still = matchMedia('(prefers-reduced-motion: reduce)');

let total = 0;
/** How far along the tape is at each step of its way down the page. */
let steps: { y: number; at: number }[] = [];

function box(element: Element) {
  const rect = element.getBoundingClientRect();
  const origin = page.getBoundingClientRect();
  return {
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    bottom: rect.bottom - origin.top,
    width: rect.width,
    height: rect.height,
  };
}

/** An S from one point to another that leaves and arrives going straight down. */
function down(x1: number, y1: number, x2: number, y2: number) {
  const half = (y2 - y1) / 2;
  return `C${x1} ${y1 + half} ${x2} ${y2 - half} ${x2} ${y2}`;
}

function lay() {
  if (getComputedStyle(svg).display === 'none') return;

  const cassette = box(document.querySelector('.intro .cassette')!);
  const windows = [...document.querySelectorAll('.page .screenshot')].map(box);
  const end = box(reel);

  // Out of the cassette's side, round the words, and down behind the first window.
  let x = cassette.left + 4;
  let y = cassette.top + cassette.height * 0.5;
  const turn = Math.max(windows[0].left + 48, x - 170);
  let d = `M${x} ${y}C${turn + 30} ${y} ${turn} ${y + 70} ${turn} ${windows[0].top + 40}`;
  x = turn;
  y = windows[0].top + 40;

  // Each window hands it to the next, on the side the next one is.
  windows.forEach((window, index) => {
    const next = windows[index + 1] ?? { ...end, left: end.left + end.width - 12, width: 0 };
    const toRight = next.left + next.width / 2 > window.left + window.width / 2;
    const out = window.left + window.width * (index === 0 ? 0.24 : toRight ? 0.72 : 0.28);
    d += down(x, y, out, window.bottom - 30);
    x = out;
    y = window.bottom - 30;

    const into = next.left + next.width * (index + 1 < windows.length ? (toRight ? 0.28 : 0.72) : 1);
    const arrive = index + 1 < windows.length ? next.top + 30 : end.top + end.height / 2;
    d += down(x, y, into, arrive);
    x = into;
    y = arrive;
  });

  path.setAttribute('d', d);
  total = path.getTotalLength();
  path.style.strokeDasharray = `${total}`;

  steps = [];
  for (let at = 0; at <= total; at += 24) steps.push({ y: path.getPointAtLength(at).y, at });
  play();
}

/** Play the tape as far as the page has been read. */
function play() {
  if (!total) return;
  const read = scrollY + innerHeight * 0.72;
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const step = still.matches || atEnd ? undefined : steps.find(({ y }) => y > read);
  const at = step ? step.at : total;
  path.style.strokeDashoffset = `${total - at}`;
  hub.style.transform = still.matches ? '' : `rotate(${(scrollY / 4) % 360}deg)`;
}

let queued = false;
addEventListener('scroll', () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    play();
  });
}, { passive: true });

still.addEventListener('change', play);
new ResizeObserver(lay).observe(page);
