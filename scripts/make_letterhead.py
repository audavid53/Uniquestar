"""Build app/public/letterhead.png (and letterhead-result.png) from the school's "LETTER HEAD.docx".

The Word letterhead draws its swoosh with shapes and sets the title in Impact,
which LibreOffice does not have (the title then wraps onto two lines). So the
text is removed from a copy of the file, the page is rendered with LibreOffice,
the top band is cropped, and the title and address are drawn back on one line
each with Inter.

    python3 scripts/make_letterhead.py "path/to/LETTER HEAD.docx"

Needs LibreOffice (soffice), pdftoppm and Pillow.
"""
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / 'app' / 'public' / 'letterhead.png'
TITLE = 'UNIQUE STAR INTERNATIONAL SCHOOL'
LINES = [
    'Elijiji Estate, Off East/West Road, Near Orian Hotel, Rumuodara, Port-Harcourt',
    'Tel: 08030848391, 07087613554  ·  www.uniquestarschools.com',
]
FONTS = Path('/usr/share/fonts/opentype/inter')
BAND = 0.27  # share of the A4 page height kept as the header band
WIDTH = 1654  # 200 dpi across A4


def blank_copy(src: Path, dst: Path) -> None:
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == 'word/document.xml':
                data = re.sub(rb'(<w:t[^>]*>)[^<]*(</w:t>)', rb'\1\2', data)
            zout.writestr(item, data)


def fit(font_path: Path, text: str, width: int, start: int) -> ImageFont.FreeTypeFont:
    size = start
    while size > 8:
        font = ImageFont.truetype(str(font_path), size)
        if font.getlength(text) <= width:
            return font
        size -= 1
    return ImageFont.truetype(str(font_path), size)


def main(docx: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        blank = tmp / 'blank.docx'
        blank_copy(Path(docx), blank)
        subprocess.run(['soffice', f'-env:UserInstallation=file://{tmp}/profile', '--headless',
                        '--convert-to', 'pdf', '--outdir', str(tmp), str(blank)], check=True, capture_output=True)
        subprocess.run(['pdftoppm', '-r', '300', '-png', '-f', '1', '-l', '1', str(tmp / 'blank.pdf'), str(tmp / 'page')], check=True)
        page = Image.open(next(tmp.glob('page*.png'))).convert('RGB')

    band = page.crop((0, 0, page.width, int(page.height * BAND)))
    band = band.resize((WIDTH, int(band.height * WIDTH / band.width)), Image.LANCZOS)
    # letterhead.png for letters; letterhead-result.png keeps the text clear of the
    # passport photo in the top-right corner of a result sheet
    for name, right_edge in (('letterhead.png', 0.965), ('letterhead-result.png', 0.80)):
        out = draw_text(band.copy(), right_edge)
        out.save(OUT.parent / name, optimize=True)
        print(f'wrote {OUT.parent / name} {out.size}')


def draw_text(band: Image.Image, right_edge: float) -> Image.Image:
    draw = ImageDraw.Draw(band)
    w = band.width
    left, right = int(w * 0.275), int(w * right_edge)
    mid = (left + right) / 2
    navy = (31, 56, 100)
    title = fit(FONTS / 'InterDisplay-Black.otf', TITLE, right - left, 80)
    draw.text((mid, int(w * 0.04)), TITLE, font=title, fill=navy, anchor='mt')
    y = int(w * 0.04) + title.size + 18
    for line in LINES:
        f = fit(FONTS / 'Inter-Medium.otf', line, right - left, 25)
        draw.text((mid, y), line, font=f, fill=(40, 40, 40), anchor='mt')
        y += f.size + 8
    return band

if __name__ == '__main__':
    if len(sys.argv) != 2 or not shutil.which('soffice'):
        sys.exit(__doc__)
    main(sys.argv[1])
