"""Build the letterhead pictures used at the top of the PDFs.

    python3 scripts/make_letterhead.py [app/public/templates/nursery.docx]

* app/public/letterhead.png        letters, fees breakdowns: scripts/letterhead-band.png (the swoosh
                                   of the school's "LETTER HEAD.docx", without its words)
* app/public/letterhead-result.png result sheets: the swoosh and large crest of the Word result
                                   template, with the title and address where the template has them

The Word files set the school's name in Impact, which LibreOffice does not have. So the result
template's drawings are rendered alone with LibreOffice, the top band is cropped, and the words
are drawn back with open-licence look-alikes from app/public/fonts: Anton for Impact, Carlito
(Calibri's metrics) for the address.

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

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'app' / 'public'
FONTS = PUBLIC / 'fonts'
TITLE = 'UNIQUE STAR INTERNATIONAL SCHOOL'
BAND = 0.27  # share of the A4 page height kept as the header band
WIDTH = 1654  # 200 dpi across A4
PT = WIDTH / 595.28  # pixels per point


def render(docx: Path, tmp: Path, keep_groups=None) -> Image.Image:
    """The top band of the first page, with all text removed (or only some drawings kept)."""
    blank = tmp / f'{docx.stem}-blank.docx'
    with zipfile.ZipFile(docx) as zin, zipfile.ZipFile(blank, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == 'word/document.xml':
                xml = data.decode('utf-8')
                if keep_groups:
                    picts = {re.search(r'id="([^"]+)"', m).group(1): m for m in re.findall(r'<w:pict>.*?</w:pict>', xml, re.S)}
                    sect = re.search(r'<w:sectPr[ >].*?</w:sectPr>(?=</w:body>)', xml, re.S).group(0)
                    head = xml[:xml.index('<w:body>') + len('<w:body>')]
                    xml = head + '<w:p><w:r>' + ''.join(picts[g] for g in keep_groups) + '</w:r></w:p>' + sect + '</w:body></w:document>'
                else:
                    xml = re.sub(r'(<w:t[^>]*>)[^<]*(</w:t>)', r'\1\2', xml)
                data = xml.encode('utf-8')
            zout.writestr(item, data)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{tmp}/profile', '--headless',
                    '--convert-to', 'pdf', '--outdir', str(tmp), str(blank)], check=True, capture_output=True)
    subprocess.run(['pdftoppm', '-r', '300', '-png', '-f', '1', '-l', '1', str(tmp / f'{blank.stem}.pdf'), str(tmp / blank.stem)], check=True)
    page = Image.open(next(tmp.glob(f'{blank.stem}*.png'))).convert('RGB')
    band = page.crop((0, 0, page.width, int(page.height * BAND)))
    return band.resize((WIDTH, int(band.height * WIDTH / band.width)), Image.LANCZOS)


def fit(font: str, text: str, width: float, start: float) -> ImageFont.FreeTypeFont:
    size = int(start)
    while size > 8 and ImageFont.truetype(str(FONTS / font), size).getlength(text) > width:
        size -= 1
    return ImageFont.truetype(str(FONTS / font), size)


def write(band: Image.Image, centre_pt: float, top_pt: float, title_width_pt: float, title_pt: float,
          lines: list, line_width_pt: float, line_pt: float, colour) -> Image.Image:
    """The school's name in Anton, then the address lines in bold, centred on centre_pt."""
    draw = ImageDraw.Draw(band)
    x = centre_pt * PT
    title = fit('Anton-Regular.ttf', TITLE, title_width_pt * PT, title_pt * PT)
    draw.text((x, top_pt * PT), TITLE, font=title, fill=colour, anchor='mt')
    y = top_pt * PT + title.getbbox(TITLE, anchor='mt')[3] + 0.35 * line_pt * PT
    for line in lines:
        f = fit('Carlito-Bold.ttf', line, line_width_pt * PT, line_pt * PT)
        draw.text((x, y), line, font=f, fill=(0, 0, 0), anchor='mt')
        y += f.size * 1.18
    return band


def main(result_template: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        result = render(Path(result_template), Path(tmp), keep_groups=['Group 3', 'Group 10'])
    letter = Image.open(Path(__file__).with_name('letterhead-band.png')).convert('RGB')

    # letters: between the swoosh and the right margin
    write(letter, 378, 24, 375, 32, [
        'Elijiji Estate, Off East/West Road, Near Orian Hotel, Rumuodara, Port-Harcourt',
        'Tel: 08030848391, 07087613554  ·  www.uniquestarschools.com',
    ], 375, 11.5, (31, 56, 100)).save(PUBLIC / 'letterhead.png', optimize=True)

    # result sheets: where the Word template has them, clear of the passport photo on the right
    write(result, 309, 64, 322, 24, [
        'ELIJIJI ESTATE OFF EAST/WEST ROAD, RUMUODARA PORT HARCOURT',
        'TEL: 08030848391, 07087613554. https://uniquestarschools.com',
    ], 306, 10, (0, 0, 0)).save(PUBLIC / 'letterhead-result.png', optimize=True)
    print('wrote', PUBLIC / 'letterhead.png', 'and', PUBLIC / 'letterhead-result.png')


if __name__ == '__main__':
    if len(sys.argv) > 2 or not shutil.which('soffice'):
        sys.exit(__doc__)
    main(sys.argv[1] if len(sys.argv) == 2 else str(PUBLIC / 'templates' / 'nursery.docx'))
