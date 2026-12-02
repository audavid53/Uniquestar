# Unique Star — school management

A mobile-first web app for Unique Star International School, backed by Supabase.

| Module | What teachers do |
| --- | --- |
| **Manage class** | Review the parents and children pre-filled from the fees ledger: names, sex, date of birth, reg. no, parents' WhatsApp numbers, passport photo (auto-cropped to 35 × 45 mm, adjustable). |
| **Prepare result** | Enter CA1 (/20), CA2 (/20) and Exam (/60) by child or by subject. Totals, grades (A … F), subject positions, student averages and the class average are calculated as you type. Download each child's result on the school's own Word template, or the whole class as a .zip. |
| **Fees** | See every family's bill, payments, balance and status for the term (admins record payments and adjust bills; teachers see their class). Families below the 60 % resumption threshold are flagged; one-tap WhatsApp reminders. |
| **Admin** | Approve teachers' class requests, promote admins, set the current term and school days, import Drive photos for every class. |

## Architecture

```
app/                       React + Vite single-page app (static hosting)
  public/templates/*.docx  result sheets prepared from the school's Word files
  src/lib/grading.js       grading scheme, totals, positions, class average (unit-tested)
  src/lib/docx.js          fills a template in the browser (JSZip)
  src/lib/photo.js         passport crop
supabase/migrations/       schema, row-level security, reference data
supabase/functions/import-drive-photo/   fetches a Drive photo, crops to passport size, stores it
scripts/prepare_templates.py             turns the school's .docx into fill-in templates
scripts/build_seed.py                    fees-ledger snapshot -> seed SQL (data kept out of git)
```

**Supabase project:** `uniquestar` (`yudxtsirkpmhneyfjkyi`, eu-west-2).

### Security model
* Teachers sign up, pick the class they teach, and wait for an admin to approve it.
* Row-level security: a teacher can only read/write children, families, fees and scores for their approved classes. Admins see everything.
* Children's photos live in a **private** storage bucket and are served with short-lived signed URLs.
* The repository is public, so **no pupil or parent data is committed** — it lives only in Supabase.

## Data that was imported
* **Fees Ledger** (Google Sheet, 2nd Term 2026/27): 97 families, their bills, discounts, balances brought forward, payments and WhatsApp numbers; 174 children placed in their classes from the "1st child … 5th child" columns.
* **Drive photos** (Pre Nursery, Nursery 1, Nursery 2 folders): 34 photos matched to ledger children by surname, which fills in their first and other names. One duplicate photo was skipped and one photo ("Arynidyn Humphery", Pre-Nursery) did not match a ledger family and is flagged for the teacher to link.
* Children without a photo are created as placeholders (surname + class) so teachers only need to fill in first names, sex and date of birth.
* Sex is left blank for teachers to set during review.

## Result templates
`scripts/prepare_templates.py` converts the four Word files (Pre-Nursery, Nursery, JSS, SS) into templates with `{{tokens}}` and a passport-photo slot inside the existing frame. Class → template:

| Classes | Template | Columns |
| --- | --- | --- |
| Crèche, Pre-Nursery | `pre_nursery` | CA (CA1 + CA2), Exams, Comment (grade remark) |
| Nursery 1, Nursery 2, Transition | `nursery` | CA1, CA2, Exams, Total, Grade, Position |
| Primary 1–6 | `jss` layout* | same |
| JSS 1–3 | `jss` | same |
| SS 1–3 | `ss` | same |

\*No primary template was supplied, so primary classes use the JSS layout with a standard primary subject list that teachers can edit. Only subjects with scores print on a child's sheet, so SS electives can stay in the list.

## Running locally

```bash
cd app
npm install
npm run dev      # http://localhost:5173
npm test         # grading + template unit tests
npm run build    # static site in app/dist
```

Optional `app/.env` overrides: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

## Importing photos
Either:
1. **From Drive** — temporarily share the class photo folders as *Anyone with the link – Viewer*, then press **Import Drive photos** (Manage class) or **Import all Drive photos** (Admin). Un-share afterwards. Or
2. **Upload** — download the Drive folder, then use **Manage class → Upload photos** and select the files; they are matched to children by file name and cropped automatically.

Each photo can be re-cropped from the child's page (**Adjust crop**).

## Sign-up emails
Supabase's built-in email service is rate-limited (a few emails per hour). Before inviting all teachers, either add an SMTP provider (Supabase → Authentication → Emails → SMTP) or turn off *Confirm email* (Authentication → Sign In / Providers → Email) — admin approval of each class already gates access.
