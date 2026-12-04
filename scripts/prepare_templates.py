"""Turn the school's Word result sheets into fill-in templates for the app.

Usage: python3 scripts/prepare_templates.py <src.docx> <out.docx>

What it does
  * puts {{tokens}} in every value cell (name, class, term, session, reg no,
    days absent, school days, age, sex, personality traits, performance
    analysis, comment, teacher)
  * reduces the subject table to the header + ONE prototype row whose cells hold
    {{subject}} {{ca1}} {{ca2}} {{exam}} {{total}} {{grade}} {{pos}}
    (pre-nursery layout: {{subject}} {{ca}} {{exam}} {{note}}, the subject comment); the app clones
    that row once per subject
  * adds a passport-size (35x45) picture inside the empty photo frame, linked
    to word/media/passport.jpeg, which the app swaps per child
"""
import io
import re
import sys
import zipfile

from lxml import etree
from PIL import Image

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
V = "urn:schemas-microsoft-com:vml"
NS = {"w": W, "v": V}
q = lambda tag: "{%s}%s" % (W, tag)

HEADER_LABELS = {
    "NAME:": "name", "CLASS:": "class", "TERM:": "term", "SESSION:": "session",
    "REG. NO:": "reg_no", "DAYS ABSENT": "days_absent",
    "NUMBER OF SCHOOL DAYS": "school_days", "AGE": "age", "SEX": "sex",
}
TRAITS = {
    "NEATNESS": "t_neatness", "ATTENTIVENESS": "t_attentiveness", "HONESTY": "t_honesty",
    "PUNTUALITY": "t_punctuality", "PUNCTUALITY": "t_punctuality",
    "COOPERATION": "t_cooperation", "LEADERSHIP": "t_leadership", "DILIGENCE": "t_diligence",
    "HEALTH": "t_health", "ORGANIZATION": "t_organization", "CREATIVE WRITING": "t_creative_writing",
}
PERFORMANCE = {
    "TOTAL": "total_score", "AVERAGE SCORE": "average", "CLASS AVERAGE": "class_average",
    "GRADE": "overall_grade", "TOTAL GRADE": "overall_grade",
}
SUBJECT_COLS = [
    (r"^CA\.?1", "ca1"), (r"^CA\.?2", "ca2"), (r"^CA$", "ca"), (r"^EXAM", "exam"),
    (r"^TOTAL", "total"), (r"^GRADE", "grade"), (r"^CLASS", "pos"), (r"^COMMENT", "note"),
]

# Photo frame "Rectangle 19": margin-left 407.25pt, top -31.5pt, 84.75 x 95.25pt.
# A 35:45 picture, 2pt inside the frame, centred horizontally.
PH = 91.25
PW = round(PH * 35 / 45, 2)
PL = round(407.25 + (84.75 - PW) / 2, 2)
PT = -29.5


def text(el):
    return "".join(el.itertext()).strip()


def set_cell(tc, value):
    paras = tc.findall("w:p", NS)
    p = paras[0]
    for extra in paras[1:]:
        tc.remove(extra)
    runs = p.findall("w:r", NS)
    rpr = runs[0].find("w:rPr", NS) if runs else None
    if rpr is None:
        ppr = p.find("w:pPr", NS)
        mark = ppr.find("w:rPr", NS) if ppr is not None else None
        rpr = mark
    for child in list(p):
        if etree.QName(child).localname in ("r", "hyperlink", "proofErr", "bookmarkStart", "bookmarkEnd"):
            p.remove(child)
    r = etree.SubElement(p, q("r"))
    if rpr is not None:
        r.append(etree.fromstring(etree.tostring(rpr)))
    t = etree.SubElement(r, q("t"))
    t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    t.text = "{{%s}}" % value


def cells(tr):
    return tr.findall("w:tc", NS)


def process_document(xml):
    root = etree.fromstring(xml)
    found = set()
    for tbl in root.iter(q("tbl")):
        rows = tbl.findall("w:tr", NS)
        first = text(rows[0]).upper()
        if first.startswith("SUBJECTS"):
            header = [text(c).upper().replace(" ", "") for c in cells(rows[0])]
            proto = rows[1]
            for i, tc in enumerate(cells(proto)):
                if i == 0:
                    set_cell(tc, "subject")
                    continue
                key = next((k for pat, k in SUBJECT_COLS if re.search(pat, header[i])), None)
                if not key:
                    raise SystemExit("unknown subject column %r" % header[i])
                set_cell(tc, key)
            for extra in rows[2:]:
                tbl.remove(extra)
            found.add("subjects")
            continue
        for ri, tr in enumerate(rows):
            tcs = cells(tr)
            labels = [text(c).upper() for c in tcs]
            if labels == ["COMMENT"] and ri + 1 < len(rows):
                set_cell(cells(rows[ri + 1])[0], "comment")
                found.add("comment")
            for i, label in enumerate(labels):
                key = None
                if label in HEADER_LABELS:
                    key = HEADER_LABELS[label]
                elif label in TRAITS:
                    key = TRAITS[label]
                elif label in PERFORMANCE and "PERFORMANCE ANALYSIS" in text(tbl).upper():
                    key = PERFORMANCE[label]
                elif label == "TEACHER:":
                    key = "teacher"
                if key and i + 1 < len(tcs):
                    set_cell(tcs[i + 1], key)
                    found.add(key)
    need = {"subjects", "name", "class", "term", "session", "comment", "teacher", "overall_grade"}
    missing = need - found
    if missing:
        raise SystemExit("template is missing %s" % sorted(missing))

    # passport picture next to the empty frame
    rect = root.xpath("//v:rect[@id='Rectangle 19']", namespaces=NS)[0]
    run = rect.getparent().getparent()  # v:rect -> w:pict -> w:r
    pict_xml = (
        '<w:r xmlns:w="%s" xmlns:v="%s" xmlns:o="urn:schemas-microsoft-com:office:office" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<w:rPr><w:noProof/></w:rPr><w:pict>"
        '<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" '
        'path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f"><v:stroke joinstyle="miter"/>'
        '<v:formulas><v:f eqn="if lineDrawn pixelLineWidth 0"/><v:f eqn="sum @0 1 0"/>'
        '<v:f eqn="sum 0 0 @1"/><v:f eqn="prod @2 1 2"/><v:f eqn="prod @3 21600 pixelWidth"/>'
        '<v:f eqn="prod @3 21600 pixelHeight"/><v:f eqn="sum @0 0 1"/><v:f eqn="prod @6 1 2"/>'
        '<v:f eqn="prod @7 21600 pixelWidth"/><v:f eqn="sum @8 21600 0"/>'
        '<v:f eqn="prod @7 21600 pixelHeight"/><v:f eqn="sum @10 21600 0"/></v:formulas>'
        '<v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/>'
        '<o:lock v:ext="edit" aspectratio="t"/></v:shapetype>'
        '<v:shape id="PassportPhoto" o:spid="_x0000_s2001" type="#_x0000_t75" '
        'style="position:absolute;margin-left:%spt;margin-top:%spt;width:%spt;height:%spt;'
        'z-index:251663361;visibility:visible">'
        '<v:imagedata r:id="rIdPassport" o:title="passport"/></v:shape></w:pict></w:r>'
    ) % (W, V, PL, PT, PW, PH)
    run.addnext(etree.fromstring(pict_xml))
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def blank_photo():
    buf = io.BytesIO()
    Image.new("RGB", (413, 531), "white").save(buf, "JPEG", quality=90)
    return buf.getvalue()


def main(src, out):
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "word/document.xml":
                data = process_document(data)
            elif item.filename == "word/_rels/document.xml.rels":
                data = data.replace(
                    b"</Relationships>",
                    b'<Relationship Id="rIdPassport" Type="http://schemas.openxmlformats.org/'
                    b'officeDocument/2006/relationships/image" Target="media/passport.jpeg"/>'
                    b"</Relationships>",
                )
            elif item.filename == "[Content_Types].xml" and b'Extension="jpeg"' not in data:
                data = data.replace(
                    b"<Default Extension=\"rels\"",
                    b'<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="rels"',
                )
            elif item.filename == "docProps/core.xml":
                # drop author / last-modified-by names from the shared template
                data = re.sub(rb"<dc:creator>.*?</dc:creator>", b"<dc:creator>Unique Star</dc:creator>", data)
                data = re.sub(rb"<cp:lastModifiedBy>.*?</cp:lastModifiedBy>", b"<cp:lastModifiedBy>Unique Star</cp:lastModifiedBy>", data)
            zout.writestr(item, data)
        zout.writestr("word/media/passport.jpeg", blank_photo())


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
