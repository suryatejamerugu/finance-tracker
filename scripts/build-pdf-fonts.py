"""Builds the PDF export fonts in src/assets/fonts from Inter 4.0 (OFL-1.1).

jsPDF's built-in Helvetica has no rupee sign, arrow or minus sign, so PDF
exports embed a small subset of Inter instead. jsPDF needs TrueType (glyf)
outlines, so the CFF curves are converted to quadratics here.

Usage: python3 scripts/build-pdf-fonts.py <folder with Inter-Regular.otf and Inter-SemiBold.otf>
Requires: pip install fonttools
"""
import sys, os
SRC = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/inter'
OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'fonts')
import sys
from fontTools.ttLib import TTFont, newTable
from fontTools.subset import Subsetter, Options
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Basic Latin, Latin-1, Latin Extended-A (names), punctuation, currency, arrows, math
ranges = list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + list(range(0x2010, 0x2027)) + [0x2030, 0x2039, 0x203A, 0x2044] \
    + list(range(0x20A0, 0x20C1)) + [0x2116, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2194, 0x21C4, 0x2212, 0x2215, 0x2248, 0x2260, 0x2264, 0x2265, 0x221E, 0x2022, 0x25CF, 0x25CB, 0x2713, 0x2715, 0x00D7]

def convert(src, dst):
    f = TTFont(src)
    opts = Options(); opts.layout_features = ['kern', 'tnum', 'lnum']; opts.notdef_outline = True; opts.name_IDs = ['*']; opts.hinting = False
    s = Subsetter(opts); s.populate(unicodes=ranges); s.subset(f)
    # CFF → glyf (quadratic)
    order = f.getGlyphOrder(); gs = f.getGlyphSet()
    glyf = newTable('glyf'); glyf.glyphOrder = order; glyf.glyphs = {}
    for name in order:
        pen = TTGlyphPen(gs)
        gs[name].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyf.glyphs[name] = pen.glyph()
    f['glyf'] = glyf
    f['loca'] = newTable('loca')
    del f['CFF ']
    if 'VORG' in f: del f['VORG']
    f['maxp'] = newTable('maxp'); m = f['maxp']
    m.tableVersion = 0x00010000; m.numGlyphs = len(order)
    for k in ['maxZones','maxTwilightPoints','maxStorage','maxFunctionDefs','maxInstructionDefs','maxStackElements','maxSizeOfInstructions','maxComponentElements']:
        setattr(m, k, 0)
    m.maxZones = 1
    f['head'].glyphDataFormat = 0
    f['post'].formatType = 2.0; f['post'].extraNames = []; f['post'].mapping = {}
    f.sfntVersion = '\x00\x01\x00\x00'
    f.save(dst)
    f2 = TTFont(dst); f2['maxp'].recalc(f2); f2.save(dst)
    cm = TTFont(dst).getBestCmap()
    print(dst, len(order), 'glyphs', 0x20B9 in cm, 0x2192 in cm)

for w in ['Regular', 'SemiBold']:
    convert(f'{SRC}/Inter-{w}.otf', f'{OUT}/Inter-{w}-pdf.ttf')
