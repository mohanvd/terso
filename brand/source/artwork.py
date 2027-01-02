"""
The Tape artwork, drawn from numbers.

Every vector file in `brand/logo/` and `brand/social/` is written by this
script, and nothing in those directories is edited by hand. The mark is
geometry, so it is described as geometry: a cassette, a rounded block with two
holes in it, one a reel and the other a play triangle. Change a number here and
every file that carries the mark changes with it, at every size, in every
colour.

The type in the wordmark and on the social cards is converted to outlines, so
the files render the same everywhere, including on GitHub, which draws an SVG
in an <img> with no access to web fonts. The outlines are read from the same
font files the player ships (Alexandria, under the SIL Open Font Licence),
and shaped by HarfBuzz, so the kerning is the font's own.

This is only needed to change the artwork. Distributing it, the icons, the
favicons, the installer bitmaps and the PNGs, is `npm run brand`, which needs
nothing but Node.

    pip install fonttools brotli uharfbuzz
    python brand/source/artwork.py
"""

from __future__ import annotations

import io
import math
import os
from dataclasses import dataclass

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FONTS = os.path.join(ROOT, 'app', 'src', 'styles', 'fonts')
LOGO = os.path.join(ROOT, 'brand', 'logo')
SOCIAL = os.path.join(ROOT, 'brand', 'social')

DISPLAY = os.path.join(FONTS, 'alexandria-latin.woff2')
TEXT = {400: os.path.join(FONTS, 'inter-400-latin.woff2'),
        500: os.path.join(FONTS, 'inter-500-latin.woff2'),
        600: os.path.join(FONTS, 'inter-600-latin.woff2')}

# ── Colour ──
# The sRGB values of the tokens in brand/tokens/tokens.css. Kept in step by
# hand, because these are the only two places colour is written down.
INK_950 = '#161513'
INK_400 = '#ABA59C'
INK_100 = '#F1EDE5'
CLAY = '#D97757'
CREAM = '#F7F0E4'


# ── The mark ──

@dataclass(frozen=True)
class Cut:
    """One drawing of the mark. Every length is a fraction of its width."""
    height: float  # the block
    corner: float  # its radius
    reel: float    # the radius of the round hole
    play: float    # the height of the triangular one
    inset: float   # from either side to the middle of a hole


# For anything drawn at 48px or larger.
FULL = Cut(height=0.652, corner=0.196, reel=0.141, play=0.300, inset=0.293)
# For anything smaller: the holes are opened up, or they close into the block.
SMALL = Cut(height=0.720, corner=0.200, reel=0.158, play=0.370, inset=0.287)


def cassette(cut: Cut, width: float, cx: float, cy: float) -> str:
    """The mark as one path, its holes wound to be holes under either rule."""
    h, r, reel = cut.height * width, cut.corner * width, cut.reel * width
    x0, y0, x1, y1 = cx - width / 2, cy - h / 2, cx + width / 2, cy + h / 2
    n = lambda *values: ' '.join(f'{v:.2f}' for v in values)
    block = (f'M{n(x0 + r, y0)}H{x1 - r:.2f}A{n(r, r)} 0 0 1 {n(x1, y0 + r)}V{y1 - r:.2f}'
             f'A{n(r, r)} 0 0 1 {n(x1 - r, y1)}H{x0 + r:.2f}A{n(r, r)} 0 0 1 {n(x0, y1 - r)}'
             f'V{y0 + r:.2f}A{n(r, r)} 0 0 1 {n(x0 + r, y0)}Z')
    rx = x0 + cut.inset * width
    ring = (f'M{n(rx - reel, cy)}A{n(reel, reel)} 0 1 0 {n(rx + reel, cy)}'
            f'A{n(reel, reel)} 0 1 0 {n(rx - reel, cy)}Z')
    # The triangle is a shade wider than it is tall, and set by its mass and
    # not its box, or it looks as though it is sliding out of the block.
    ph, pw = cut.play * width, cut.play * width * 0.92
    px = x1 - cut.inset * width - pw * 0.42
    soft = ph * 0.09
    top, tip, low = (px, cy - ph / 2), (px + pw, cy), (px, cy + ph / 2)

    def towards(p, q, d):
        length = math.hypot(q[0] - p[0], q[1] - p[1])
        return (p[0] + (q[0] - p[0]) * d / length, p[1] + (q[1] - p[1]) * d / length)

    corners = [top, low, tip]
    play = ''
    for i, corner in enumerate(corners):
        before, after = corners[i - 1], corners[(i + 1) % 3]
        a, b = towards(corner, before, soft), towards(corner, after, soft)
        play += f'{"L" if i else "M"}{n(*a)}Q{n(*corner)} {n(*b)}'
    return block + ring + play + 'Z'


def draw(d: str, fill: str) -> str:
    return f'<path d="{d}" fill="{fill}" fill-rule="evenodd"/>'


def document(width, height, body, defs='', title='Tape'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:g}" height="{height:g}" '
            f'viewBox="0 0 {width:g} {height:g}" role="img" aria-label="{title}">'
            f'<title>{title}</title>'
            + (f'<defs>{defs}</defs>' if defs else '') + body + '</svg>\n')


def mark_file(cut: Cut, fill: str, size: float = 512) -> str:
    return document(size, size, draw(cassette(cut, size * 0.92, size / 2, size / 2), fill))


def icon_file(cut: Cut, width: float, size: float = 1024) -> str:
    """The application icon: a cream cassette on a tile of clay, which is found as
    easily on a dark taskbar as on a light one. `width` is the cassette as a
    share of the tile."""
    return document(size, size, f'<rect width="{size:g}" height="{size:g}" rx="{size * 0.22:.1f}" fill="{CLAY}"/>'
                    + draw(cassette(cut, size * width, size / 2, size / 2), CREAM))


# ── Type ──

_fonts: dict = {}


def _font(path: str, wght: int | None):
    key = (path, wght)
    if key not in _fonts:
        font = TTFont(path)
        if 'fvar' in font and wght is not None:
            font = instantiateVariableFont(font, {'wght': wght})
        buf = io.BytesIO()
        font.flavor = None
        font.save(buf)
        _fonts[key] = (font, buf.getvalue())
    return _fonts[key]


@dataclass
class Line:
    d: str
    width: float
    cap: float
    x_height: float


def setline(text: str, path: str, size: float, x: float = 0, baseline: float = 0,
            wght: int | None = None, tracking: float = 0.0) -> Line:
    """`text` as outline path data, `size` px, its baseline at `baseline`.
    `tracking` is in em and is added between letters, not after the last."""
    font, data = _font(path, wght)
    upem = font['head'].unitsPerEm
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(hb.Font(hb.Face(data)), buf, {'kern': True, 'liga': True})
    glyphs, order = font.getGlyphSet(), font.getGlyphOrder()
    scale = size / upem
    pen = SVGPathPen(glyphs)
    advance = 0.0
    count = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        transform = (scale, 0, 0, -scale,
                     x + (advance + pos.x_offset) * scale, baseline - pos.y_offset * scale)
        glyphs[order[info.codepoint]].draw(TransformPen(pen, transform))
        advance += pos.x_advance + (tracking * upem if i < count - 1 else 0)
    os2 = font['OS/2']
    return Line(pen.getCommands(), advance * scale, os2.sCapHeight * scale, os2.sxHeight * scale)


WORD = dict(text='Tape', path=DISPLAY, wght=800, tracking=-0.035)


def lockup(cap_px: float, x: float, baseline: float, mark: str, ink: str) -> tuple[str, float]:
    """The mark and the name side by side. Returns (body, width).

    Proportioned from the name's cap height, so it is the same drawing at any
    size: the mark is as tall as a capital and centred on it, and the gap
    between them is a third of one.
    """
    probe = setline(WORD['text'], WORD['path'], 100, wght=WORD['wght'], tracking=WORD['tracking'])
    size = cap_px / probe.cap * 100
    width = cap_px * 1.08 / FULL.height
    word_x = x + width + cap_px * 0.36
    line = setline(WORD['text'], WORD['path'], size, word_x, baseline,
                   wght=WORD['wght'], tracking=WORD['tracking'])
    return (draw(cassette(FULL, width, x + width / 2, baseline - cap_px / 2), mark)
            + f'<path d="{line.d}" fill="{ink}"/>', word_x + line.width - x)


def wordmark_file(ink='currentColor') -> str:
    size = 200
    line = setline(WORD['text'], WORD['path'], size, 0, 0, wght=WORD['wght'], tracking=WORD['tracking'])
    pad = 4
    top = -line.cap - pad
    below = line.cap * 0.38  # the p
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{line.width + 2 * pad:.0f}" '
            f'height="{line.cap + below + 2 * pad:.0f}" viewBox="{-pad} {top:.2f} {line.width + 2 * pad:.2f} '
            f'{line.cap + below + 2 * pad:.2f}" role="img" aria-label="Tape"><title>Tape</title>'
            f'<path d="{line.d}" fill="{ink}"/></svg>\n')


def lockup_file(mark: str, ink: str) -> str:
    """Centred on the capitals, so there is as much room above as below the p."""
    cap = 100
    pad = 16
    body, width = lockup(cap, pad, pad + cap * 1.38, mark, ink)
    height = cap * 1.76 + 2 * pad
    return document(round(width + 2 * pad), round(height), body)


# ── Social cards ──

def card(width, height, *, cap, title='Tape'):
    """A social card: the mark and the name, large, in cream on the clay. Nothing
    else, because it is usually seen the size of a stamp."""
    _, across = lockup(cap, 0, 0, CREAM, CREAM)
    # Centred on the capitals, with the p hanging below them.
    body, _ = lockup(cap, (width - across) / 2, height / 2 + cap * 0.44, CREAM, CREAM)
    return document(width, height, f'<rect width="{width}" height="{height}" fill="{CLAY}"/>' + body, title=title)


def write(directory, name, content):
    os.makedirs(directory, exist_ok=True)
    with open(os.path.join(directory, name), 'w', encoding='utf-8', newline='\n') as handle:
        handle.write(content)
    print(os.path.relpath(os.path.join(directory, name), ROOT))


if __name__ == '__main__':
    write(LOGO, 'tape-mark.svg', mark_file(FULL, CLAY))
    write(LOGO, 'tape-mark-small.svg', mark_file(SMALL, CLAY))
    write(LOGO, 'tape-mark-mono.svg', mark_file(FULL, 'currentColor'))
    write(LOGO, 'tape-mark-small-mono.svg', mark_file(SMALL, 'currentColor'))
    write(LOGO, 'tape-wordmark.svg', wordmark_file())
    write(LOGO, 'tape-lockup-dark.svg', lockup_file(CLAY, INK_100))
    write(LOGO, 'tape-lockup-light.svg', lockup_file(CLAY, INK_950))
    write(LOGO, 'tape-icon.svg', icon_file(FULL, 0.74))
    # For 32px and under: the small cut, drawn a little larger.
    write(LOGO, 'tape-icon-small.svg', icon_file(SMALL, 0.84))
    write(SOCIAL, 'og-image.svg', card(1200, 630, cap=170))
    write(SOCIAL, 'github-social.svg', card(1280, 640, cap=176))
    write(SOCIAL, 'readme-banner.svg', card(1280, 360, cap=110))
