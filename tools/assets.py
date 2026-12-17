#!/usr/bin/env python3
"""Makes the MSIX tile and logo images from gallery.ico. usage: assets.py <icon.ico> <out dir>"""
import os, sys
from PIL import Image
ico, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
src = Image.open(ico); src.size = (256, 256); src = src.convert('RGBA')
def tile(w, h, icon, name):
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    ic = src.resize((icon, icon), Image.LANCZOS)
    im.paste(ic, ((w - icon) // 2, (h - icon) // 2), ic)
    im.save(os.path.join(out, name))
tile(44, 44, 44, 'Square44x44Logo.png')
tile(50, 50, 50, 'StoreLogo.png')
tile(150, 150, 96, 'Square150x150Logo.png')
tile(310, 150, 96, 'Wide310x150Logo.png')
print('assets made in', out)
