#!/usr/bin/env python3
"""Generate Android launcher icons + the in-app logo from assets/icon-source.jpg.
Usage: python3 scripts/make-icons.py   (needs Pillow)"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

root = Path(__file__).resolve().parent.parent
src = Image.open(root / 'assets/icon-source.jpg').convert('RGB')
side = min(src.size)
src = src.crop(((src.width - side) // 2, (src.height - side) // 2, (src.width + side) // 2, (src.height + side) // 2))
res = root / 'client/android/app/src/main/res'

def square(size):
    return src.resize((size, size), Image.LANCZOS)

def foreground(size):  # adaptive icon layer: blurred backdrop + sharp image kept inside the safe zone
    bg = square(size).filter(ImageFilter.GaussianBlur(size / 14))
    inner = int(size * 0.74)
    bg.paste(square(inner), ((size - inner) // 2, (size - inner) // 2))
    return bg

def rounded(size, radius):
    img = square(size).convert('RGBA')
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius * 4, fill=255)
    img.putalpha(mask.resize((size, size), Image.LANCZOS))
    return img

legacy = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
for d, s in legacy.items():
    out = res / f'mipmap-{d}'
    rounded(s, s // 5).save(out / 'ic_launcher.png')
    rounded(s, s // 2).save(out / 'ic_launcher_round.png')
    foreground(int(s * 108 / 48)).save(out / 'ic_launcher_foreground.png')

logo = rounded(192, 96)
(root / 'client/src/assets').mkdir(parents=True, exist_ok=True)
logo.save(root / 'client/src/assets/logo.png')
print('icons written')

# ---- splash screens: dark background with the logo in the middle ----
BG = (31, 30, 29)
for splash in res.glob('drawable*/splash.png'):
    w, h = Image.open(splash).size
    d = int(min(w, h) * 0.34)
    canvas = Image.new('RGB', (w, h), BG)
    canvas.paste(rounded(d, d // 2), ((w - d) // 2, (h - d) // 2), rounded(d, d // 2))
    canvas.save(splash)
# Android 12+ splash icon (drawn inside a circle, so keep padding around the logo)
icon = Image.new('RGBA', (576, 576), (0, 0, 0, 0))
icon.paste(rounded(384, 192), (96, 96), rounded(384, 192))
icon.save(res / 'drawable/splash_icon.png')
print('splash written')
