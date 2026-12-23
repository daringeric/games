"""The guide's pictures, from the photographs guide-pictures.mjs took.

    python3 scripts/guide-pictures.py <folder with the pngs>

Writes src/assets/guide/*.webp, 1200 x 600.
"""
import sys
from pathlib import Path

from PIL import Image

source = Path(sys.argv[1])
target = Path(__file__).resolve().parent.parent / 'src' / 'assets' / 'guide'
target.mkdir(parents=True, exist_ok=True)
for name in ('cable', 'cabinet', 'crew', 'homes', 'grow'):
    image = Image.open(source / f'{name}.png').convert('RGB')
    if name == 'crew':
        # In close: the diggers are small on the whole picture.
        image = image.crop((800, 320, 2000, 920))
    image = image.resize((1200, 600), Image.LANCZOS)
    image.save(target / f'{name}.webp', quality=80, method=6)
    print(name, (target / f'{name}.webp').stat().st_size)
