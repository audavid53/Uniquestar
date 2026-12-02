"""Build seed SQL (families, students, fee bills, payments) from a fees-ledger snapshot.

Usage: python3 scripts/build_seed.py ledger.psv photos.psv [--compact] > seed.sql

ledger.psv  one family per line, pipe separated:
    sno|parent|fees_after_discount|discount|outstanding|paid|class1;class2;...|mr_phone|mrs_phone
photos.psv  one Drive photo per line ('#' lines ignored):
    ledger_sno|child_order|class|drive_file_id|drive_file_name|surname|first_name|other_names
    use '-' for ledger_sno/child_order when the photo matches no ledger child.

The snapshot files hold parents' phone numbers and children's names, so keep them
out of git; the generated SQL is run straight against Supabase.
"""
import re
import sys

ORD = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th"}
TERM = "(select id from public.terms where session = '2026/2027' and name = '2nd Term')"


def lit(v):
    if v is None or v == "":
        return "null"
    return "'" + str(v).replace("'", "''") + "'"


def txt(v):
    return "'" + (v or "").replace("'", "''") + "'"


def phone(raw):
    d = re.sub(r"\D", "", raw or "")
    if not d:
        return None
    if d.startswith("234"):
        d = d[3:]
    d = d.lstrip("0")
    return "+234" + d if len(d) == 10 else raw.strip()


def clean_surname(s):
    return re.sub(r"\(.*?\)", "", s).strip().title()


def main(ledger_path, photos_path):
    families, slots = [], {}
    for line in open(ledger_path, encoding="utf8"):
        if not line.strip():
            continue
        sno, parent, fees, disc, outst, paid, classes, mr, mrs = line.rstrip("\n").split("|")
        sno = int(sno)
        families.append(dict(sno=sno, parent=parent.strip(), fees=fees, disc=disc, outst=outst,
                             paid=float(paid or 0), mr=phone(mr), mrs=phone(mrs)))
        for i, c in enumerate([c for c in classes.split(";") if c], start=1):
            slots[(sno, i)] = dict(cls=c, surname=clean_surname(parent), first="", other="",
                                   photo=None, note=f"From fees ledger: {ORD[i]} child of {parent.strip()} - confirm name, sex and date of birth")
    extras = []
    for line in open(photos_path, encoding="utf8"):
        if not line.strip() or line.startswith("#"):
            continue
        sno, order, cls, fid, fname, surname, first, other = line.rstrip("\n").split("|")
        photo = dict(id=fid, name=fname)
        if sno == "-":
            extras.append(dict(cls=cls, surname=surname, first=first, other=other, photo=photo,
                               note=f"Photo '{fname}' did not match a parent in the fees ledger - link the family"))
            continue
        slot = slots[(int(sno), int(order))]
        if slot["cls"] != cls:
            raise SystemExit(f"class mismatch for {fname}: ledger says {slot['cls']}")
        slot.update(surname=surname, first=first, other=other, photo=photo,
                    note=f"Matched to Drive photo '{fname}' - confirm spelling, sex and date of birth")

    out = ["begin;"]
    for f in families:
        out.append(
            "insert into public.families (ledger_sno, surname, father_phone, mother_phone) values "
            f"({f['sno']}, {lit(f['parent'])}, {lit(f['mr'])}, {lit(f['mrs'])});")
        out.append(
            "insert into public.fee_bills (family_id, term_id, fees_after_discount, discount, brought_forward) "
            f"select id, {TERM}, {f['fees'] or 0}, {f['disc'] or 0}, {f['outst'] or 0} from public.families where ledger_sno = {f['sno']};")
        if f["paid"]:
            out.append(
                "insert into public.payments (family_id, term_id, amount, method, reference) "
                f"select id, {TERM}, {f['paid']}, 'Imported', 'Fees Ledger Paid 1' from public.families where ledger_sno = {f['sno']};")

    def student(fam_sql, order, s):
        p = s["photo"] or {}
        return (
            "insert into public.students (family_id, child_order, class_id, surname, first_name, other_names, "
            "drive_file_id, drive_file_name, source_note) "
            f"select {fam_sql}, {order}, c.id, {txt(s['surname'])}, {txt(s['first'])}, {txt(s['other'])}, "
            f"{lit(p.get('id'))}, {lit(p.get('name'))}, {lit(s['note'])} from public.classes c where c.name = {lit(s['cls'])};")

    for (sno, order), s in sorted(slots.items()):
        out.append(student(f"(select id from public.families where ledger_sno = {sno})", order, s))
    for s in extras:
        out.append(student("null", "null", s))
    out.append("commit;")
    print("\n".join(out))
    print(f"-- {len(families)} families, {len(slots)} ledger children, {len(extras)} unmatched photos, "
          f"{sum(1 for s in slots.values() if s['photo'])} children matched to photos", file=sys.stderr)




def compact(ledger_path, photos_path):
    """Same data as main(), as one short statement (JSON arrays expanded in SQL)."""
    import json
    fams, kids = [], []
    for line in open(ledger_path, encoding="utf8"):
        if not line.strip():
            continue
        sno, parent, fees, disc, outst, paid, classes, mr, mrs = line.rstrip("\n").split("|")
        fams.append([int(sno), parent.strip(), int(fees or 0), int(disc or 0), int(outst or 0),
                     int(float(paid or 0)), phone(mr), phone(mrs)])
        for i, c in enumerate([c for c in classes.split(";") if c], start=1):
            kids.append([int(sno), i, c, clean_surname(parent), "", "", None, None])
    index = {(k[0], k[1]): k for k in kids}
    for line in open(photos_path, encoding="utf8"):
        if not line.strip() or line.startswith("#"):
            continue
        sno, order, cls, fid, fname, surname, first, other = line.rstrip("\n").split("|")
        if sno == "-":
            kids.append([None, None, cls, surname, first, other, fid, fname])
        else:
            index[(int(sno), int(order))][3:] = [surname, first, other, fid, fname]
    j = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":")).replace("'", "''")
    return f"""begin;
with f as (select * from jsonb_array_elements('{j(fams)}'::jsonb) e)
insert into public.families (ledger_sno, surname, father_phone, mother_phone)
select (e->>0)::int, e->>1, e->>6, e->>7 from f;
with f as (select * from jsonb_array_elements('{j(fams)}'::jsonb) e), t as ({TERM[1:-1]})
insert into public.fee_bills (family_id, term_id, fees_after_discount, discount, brought_forward)
select fa.id, (select id from t), (e->>2)::numeric, (e->>3)::numeric, (e->>4)::numeric
from f join public.families fa on fa.ledger_sno = (e->>0)::int;
insert into public.payments (family_id, term_id, amount, method, reference)
select fb.family_id, fb.term_id, (e->>5)::numeric, 'Imported', 'Fees Ledger Paid 1'
from jsonb_array_elements('{j(fams)}'::jsonb) e
join public.families fa on fa.ledger_sno = (e->>0)::int
join public.fee_bills fb on fb.family_id = fa.id
where (e->>5)::numeric > 0;
insert into public.students (family_id, child_order, class_id, surname, first_name, other_names,
  drive_file_id, drive_file_name, source_note)
select fa.id, (e->>1)::int, c.id, e->>3, e->>4, e->>5, e->>6, e->>7,
  case when e->>6 is null then 'From fees ledger: child ' || (e->>1) || ' of ' || fa.surname || ' - confirm name, sex and date of birth'
       when fa.id is null then 'Photo ''' || (e->>7) || ''' did not match a parent in the fees ledger - link the family'
       else 'Matched to Drive photo ''' || (e->>7) || ''' - confirm spelling, sex and date of birth' end
from jsonb_array_elements('{j(kids)}'::jsonb) e
join public.classes c on c.name = e->>2
left join public.families fa on fa.ledger_sno = (e->>0)::int;
commit;"""


if __name__ == "__main__":
    if "--compact" in sys.argv:
        print(compact(sys.argv[1], sys.argv[2]))
    else:
        main(sys.argv[1], sys.argv[2])
