# Draws featherpdf's tiny Rupee fonts (one glyph, U+20B9, plus space) from
# scratch, sized to sit with Helvetica/Arial digits. Regular and bold.
# Run: python3 scripts/rupee.py  (needs fontTools)
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

K = 0.41421356  # quarter circle as two quadratic segments

def rupee(t):
    p = TTGlyphPen(None)
    def rect(x0, y0, x1, y1):
        p.moveTo((x0, y0)); p.lineTo((x0, y1)); p.lineTo((x1, y1)); p.lineTo((x1, y0)); p.closePath()
    top, cy = 718, 718 - 200 + 0
    r = 200
    cx = 230
    rect(40, top - t * 0.9, 516, top)            # top bar
    rect(40, 548 - t * 0.9, 516, 548)            # second bar
    # bowl: half ring on the right, from the top bar down to y = 318
    ro, ri = r, r - t
    cy = top - r
    p.moveTo((cx, cy + ro))
    p.qCurveTo((cx + ro * K, cy + ro), (cx + ro, cy + ro * K), (cx + ro, cy))
    p.qCurveTo((cx + ro, cy - ro * K), (cx + ro * K, cy - ro), (cx, cy - ro))
    p.lineTo((cx, cy - ri))
    p.qCurveTo((cx + ri * K, cy - ri), (cx + ri, cy - ri * K), (cx + ri, cy))
    p.qCurveTo((cx + ri, cy + ri * K), (cx + ri * K, cy + ri), (cx, cy + ri))
    p.closePath()
    rect(40, cy - ro, cx + 1, cy - ri)           # bowl's bottom stroke, back to the left
    # leg: from the bowl's end down to the baseline
    y = cy - ri
    p.moveTo((60, y)); p.lineTo((60 + t * 1.45, y)); p.lineTo((500, 0)); p.lineTo((500 - t * 1.45, 0)); p.closePath()
    return p.glyph()

for name, t, style in (('rupee', 86, 'Regular'), ('rupee-bold', 136, 'Bold')):
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(['.notdef', 'space', 'rupee'])
    fb.setupCharacterMap({0x20: 'space', 0x20B9: 'rupee'})
    empty = TTGlyphPen(None).glyph()
    fb.setupGlyf({'.notdef': empty, 'space': empty, 'rupee': rupee(t)})
    fb.setupHorizontalMetrics({'.notdef': (500, 0), 'space': (278, 0), 'rupee': (556, 40)})
    fb.setupHorizontalHeader(ascent=905, descent=-212)
    fb.setupNameTable({'familyName': 'featherpdf Rupee', 'styleName': style,
                       'copyright': 'featherpdf, MIT licence', 'psName': 'FeatherRupee-' + style})
    fb.setupOS2(sTypoAscender=718, sTypoDescender=-207, usWinAscent=905, usWinDescent=212, usWeightClass=700 if style == 'Bold' else 400)
    fb.setupPost()
    fb.save(f'fonts/{name}.ttf')
    print(name, open(f'fonts/{name}.ttf', 'rb').read().__len__(), 'bytes')
