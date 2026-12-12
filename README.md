# Unique Star — school management

A mobile-first web app for Unique Star International School, backed by Supabase.

Everything is behind the **☰ menu**; each screen has one main button.

**Teachers** follow three steps for each class. The class / form teacher sees where each step stands on *My class* (*Preparing the results*) and in a strip of three steps at the top of every step's page; each step opens with a tap.

1. **Check children** (class teacher) - names, boy/girl, age, reg. no, parents' WhatsApp numbers. The summary shows how many children are checked and how many have **all their details**: surname, first name, boy/girl, age, **reg. no**, passport photo, a family and at least one parent's WhatsApp number. It lists what is missing, and *Data missing* lists those children. The step is done only when every child is checked **and** has all of these (a child's dot stays amber until then).
2. **Enter scores** - pick a subject, type CA 1 (/20), CA 2 (/20), Exam (/60). Totals and grades appear instantly and save by themselves. A child who missed a CA or the exam: tap **Absent** under that box; it counts as 0 and prints as "-" on the result sheet. **Crèche and Pre-Nursery** have no numbers: tap a letter (A–F) for CA and for the exam, or Absent, and write a short comment for each child in each subject. Scores always go into the current term. Subject teachers only see their subjects. The summary shows **how many subjects are recorded** (a ✓ on each recorded subject) and how many children have the exam in the open subject. In JSS and SS the form teacher also sees **who has recorded their scores** (a teacher has recorded when all their subjects are).
   *Recorded* means every child who takes the subject has an exam mark (or Absent). In SS a subject is for the children with marks in it (electives such as Literature with 3 takers). A child with no marks in any subject, once half the class's subjects have marks, is left out and named (usually a child who has left); they get no result sheet. A child who does not take a subject: tap **Does not offer this subject** under their marks (Undo to reverse). They need no marks in it, the class is not kept waiting for them, and the subject is left off their result sheet (`scores.not_offered`). In Crèche and Pre-Nursery a subject is recorded only when each child has the exam letter **and** the subject comment.
   The class list at the top shows, for a class teacher, the first step still open (*Children 12/15*, *Scores 9/11*, *Comments 4/15*) and three small step markers; **Results done** only when all three steps are done: every child checked with all their details (photo included), every subject recorded, and every comment and behaviour rating written. A subject teacher sees *Scores 2/3* / *Scores done* for their own subjects.
3. **Results & comments** (class teacher) - step 3 is done when every child has a **comment and every behaviour rating**, whether or not all the scores are in yet (each child shows *✓ Comment* / *✓ Behaviour*). A result is ready to print when it has every mark, the comment and the behaviour. Class ranked by average with the class average (Pre-Nursery: each child's total grade, the average of their letters, A = 5 … F = 0, rounded); per child: comment, behaviour, days absent, **Preview result**: the result sheet opens on screen (as pictures of the pages, so it works on phones) with a **Download PDF** button (a Word copy is still offered). **Preview whole class** shows one PDF, a page per child. Any term can be chosen. The PDF follows the Word result template: its swoosh and large crest, the school's name in an Impact look-alike, Bahnschrift-style table text, the name in heavy black capitals; rows grow or shrink so each child fits one page.
   * **What's left, child by child:** each child shows *✓ Done*, *Ready to mark done*, or *N left* with the list (missing marks by subject, comment, behaviour, the child's details, and the reviewer's issues). Filter *All / Left / Done / Issues*.
   * **Mark done:** on each child's result (asks first if something is still left; *Not done yet* undoes it).
   * **Send for review:** the main button sends the class's results to the administrators. With anything unresolved it reads *Send with N issues unresolved*, lists what is left and asks for a note; sending is never blocked.
   * **Review:** an administrator approves, or sends the results back with a note and issues raised on single children (that child goes back to *not done*) or on the whole class. The teacher marks issues fixed and presses **Resend after review**; every send, resend, return and approval is kept in the history (round 1, 2, …). Administrators see the classes waiting for review at the top of Results.

A teacher can teach any number of classes, as class teacher in some and subject teacher in others (*My classes*); a super admin approves each.
The **TEACHER** on a result sheet is always the class's approved class teacher (form teacher in JSS/SS), written as in their profile; each teacher sets how their name appears under **☰ → My profile** (also phone and password).
In **JSS and SS** the class lead is the **form teacher**: they cross-check the class list, parents and every subject's scores, write the comments and print the result sheets, and tick the subjects they teach as well (subject teachers enter their own scores).

**Staff duties** (given by a super admin under Admin -> Staff):

| Duty | Sees |
| --- | --- |
| Financial administrator | **💰 Finance** and **💬 Parent messages** (reminders, the WhatsApp log, replies), plus their own classes |
| Digital administrator | **Photos** for every class: bulk upload, Drive import, re-frame; passport crop with blue background |
| Head of Nursery / Grade / Secondary | **Subject lists** for the classes in their section |
| Administrator (general) | Every class page, **Photos**, **Subject lists** and **📝 Letters & documents** (download and print; the accounts office sends to parents). Not finance, not parent messages, not the Admin page |
| Super administrator | Everything: finance, parent messages, letters, **👪 Families & staff** and the **Admin** page (approving teachers, staff duties, classes, terms). Only a super admin can change or delete a **confirmed payment**, confirm a payment inside the app, or delete a letter, certificate, sent-message record or saved copy of a sent PDF. Set only in the database (`profiles.super_admin`), never from the app. |

The app can be added to a phone's home screen (web-app manifest with the school crest).

## Finance

Laid out like the *Fees Ledger* sheet: per family, the term's fees after discount, **last term's outstanding**, total due, paid and balance.

* The top cards show what has been collected, what is left, and how much of **last term's outstanding** is still unpaid.
* Filters: **Follow up** (who to chase first: owing last term, below 60% of fees, longest since a reminder), **Owe last term**, **Below 60%**, **⚠ Serious default** (see the credit score below), **Owing**, **Paid**, **WhatsApp payments**. Any list downloads as a PDF.
* **＋ Record a payment** → pick the family → type the amount, choose **Cash / Transfer / POS**, save. The new balance shows before saving. Payments clear last term's outstanding first.
* **Split a payment**: one amount can be divided into school fees and other bills: **Uniform**, **Lesson fee**, **Books** or **Other** (with a description). E.g. ₦88,000 = ₦66,000 school fees + ₦22,000 uniform. Split it while recording, later with **✂ Split** on a saved payment, or on the confirmation screen before it is sent. The parts are saved as linked rows (`resplit_payment` replaces them in one step); only the school-fees part counts towards the fees balance, and the confirmation message names each part.
* Once the proprietress confirms a payment it shows 🔒 *Confirmed* and only a super admin can edit or delete it.
* **Bill & contacts** fills in the **number of children** from the class lists, with each child's tuition and the schedule discount (3 children ₦10,000; 4 children half the 4th child's tuition; 5 or more the 5th child's tuition).
* **Extra discount** (Bill & contacts): on top of the schedule discount, give a family a **percentage of their total tuition** (every child's tuition added up) and/or a **fixed ₦ amount**, with a reason. E.g. 3 children, tuition ₦155,000, 10% extra: ₦10,000 (3rd child) + ₦15,500 (10% of tuition) = ₦25,500 off. *Fill in the bill* puts the result in *Fees after discount* and *Discount given* (the whole discount, so the breakdown PDF and messages show it).
* The **fees breakdown PDF** follows the school's Word fee schedule: serif title, shaded table with borders, summary with the balance due, notes and account details (fonts Carlito and Caladea in `app/public/fonts`, metric-compatible with Calibri and Cambria, SIL OFL).
* Each family also has **Remind** (WhatsApp reminder from the library), **Breakdown** (fees breakdown PDF, download or send), **History** (notes, promises to pay, every message sent) and **Bill & contacts**.

### Parent credit score

Measures such as **withholding privileges** or a **fee drive** are for serious and persistent fee defaults, never for a small balance or a one-off delay from a family that has always paid. The score also rewards **paying early**. It counts from **1st Term 2026/2027** (ended 3 December 2026); nothing before it counts.

Every family that owes shows a **★ score** (0–100) in the lists, and a banner at the top of the family with what staff should do. The **★ Credit score** tab explains it.

**Fee policy:** at least **60%** of the fees **before resumption**, and the **balance by the end of the first month** (a month after resumption, e.g. 6 January → 6 February; or the *Clear balance by* date in Finance settings when it is later than resumption).

Each term is judged by **when its fees were paid in full**, against the policy, using the term's dates (Admin → Terms: *Resumption*, *Exams begin*, *Last day*; for the term being collected, the resumption date in Finance settings):

| Paid in full | Counts as |
| --- | --- |
| before resumption | 100% **+ 5 bonus points** |
| on policy: 60% or more before resumption, the rest within the first month | 85% |
| within the first month, but under 60% before resumption | 70% |
| after the first month, before the exams (outside the policy) | 55% |
| after the exams (by the last day) | 45% |
| after the term ended | 35% |
| not paid in full | 30% × the share paid |

The score depends **only on when fees are paid**. Promises to pay stay in the History tab as notes for the office; they do not change the score.

| Part | Points | What it looks at |
| --- | --- | --- |
| Payment history | 50 | Earlier terms since 1st Term 2026/2027, by when they were paid in full (no earlier term: 70%). 1st Term's payments are not in the app: it is read from what was still owed from it on the 2nd Term bill (nothing owed = paid in full, date not known), and the bursar can set when each family finished paying (*Earlier terms*). |
| This term | 50 | Paid in full: by when. Before resumption nobody is late: 70%, rising with each payment to 100%. After resumption: the best stage still within reach × (50% + 50% × the share paid), so every payment raises the score at once. |
| Early payment bonus | +10 | 5 points for each term paid in full before resumption. |

**80+ Excellent** (needs two terms on record; the term being collected counts once paid) · **65–79 Good** · **45–64 Fair** · **below 45 Poor**.

* Excellent / Good: reminders and payment plans only. Fair: a call or meeting first, then a final notice.
* Withholding privileges or a fee drive is **within policy only** when the score is Poor **and** the balance is 25% or more of the fees **and** there is a pattern: at least two of: last term's fees unpaid, below 60% after resumption, the balance not paid by the end of the first month, two or more earlier terms not paid. Those families are listed under **⚠ Serious default**.
* **Record an action** logs reminders, calls, payment plans, final notices and serious measures with the score at the time. An action outside the policy is refused unless a **super admin** writes the reason (checked in the database too); the log can only be deleted by a super admin.
* **Messages** mention the score gently with `{{credit_note}}` (in the fees reminder, breakdown, end-of-term packet and payment confirmation), e.g. *Thank you for paying before resumption. This commitment helps us plan better and attracts bonus points to your credit score, so should you ever fall short in future, your wards will be given more grace.* — or, while something is owed, the policy date: pay in full before resumption for bonus points, or the balance by the end of the first month; once that date has passed, that the balance was due by then.
* **Results ready** messages (below) introduce the score to each family once a term.

### Payments sent on WhatsApp

1. A parent sends a receipt (picture or PDF) or a message such as "I have paid 50k" to the school's WhatsApp number (Evolution API instance **Unique Star**).
2. Gemini reads it: amount, date, method, reference, payer, and whether the money went to the school's account. The family is matched by WhatsApp number, then by surname. Possible duplicates are flagged.
3. Clear cases go straight to the **proprietress on WhatsApp** with a summary and a link. Anything unsure waits under *Finance → WhatsApp payments* for the office to choose the family / fix the amount and press *Send to the proprietress*.
4. The link (`#/confirm/<token>`, no login, valid 14 days) shows the receipt, the split, the balance before and after, and the **parent's confirmation message** built from the template. She can edit it, then **Confirm payment and send**: the payment is recorded as confirmed and the message goes from the school number to **both parents, one after the other** (the parent who sent the receipt first; each greeting uses their own name, e.g. *Good day, Mrs. Eyen.*). Or *This money has not come in*.

When a parent sends a receipt and *auto thank-you* is on, they get a short reply after a pause (30–110 seconds, *Finance → Settings*; once per batch of receipts): *Thank you … We have received your payment details. We will make confirmation and update our record.*

Payments recorded at the office can be sent to her the same way (*Send to proprietress to approve*). A super admin can also confirm in the app.

**Receipts that did not come through.** *📎 Upload receipt* (beside *＋ Record a payment*, and under *WhatsApp payments*) takes a picture, screenshot or PDF of a receipt: Gemini reads it and it joins the list like a WhatsApp receipt. *🔄 Check for missed messages* (WhatsApp payments, and the message log) reads the last 24 hours from the WhatsApp server again and handles anything the webhook missed (the server was down) or could not read (Gemini busy: it tries again, then a lighter model, and the message is marked *Not read yet*). A caption the parent edits arrives as a separate locked message; it leads back to the picture, which is read instead.

## Parent messages

A growing library of message types (fees packet, fees breakdown, payment confirmation, reminder, end of year, general, and any new type staff add). Each has a body with `{{placeholders}}` (a line whose placeholder is empty is left out), optional attachments (the family's fees breakdown PDF, or files from *School PDFs*, optionally only for JSS 3 / SS 3), and optionally a **skill**: instructions Gemini follows to personalise each family's message. *＋ New message type* can be drafted by Gemini from a sentence.

**Reply**: in *Sent & received*, tap a parent's message. Gemini drafts a reply from the conversation and the family's facts (children, fees, balance; say what it should say if you like); edit it and *Send on WhatsApp*.

**Message after recording a payment**: in a family's *💳 Payment* tab, *✨ Write a message to the parent* (or *Write my own message* right after saving one). Type instructions ("thank them, remind them the balance is due before resumption"), *Generate*: Gemini writes it from the family's payments this term, balance, children and recent messages, never inventing figures. Edit, choose both parents or one (each is greeted by their own name) and send. On the confirmation screen the proprietress can also type instructions and *✨ Rewrite* the confirmation; every amount and date stays as it is.

**Send** → choose who (everyone, owing, owe last term, below 60%, a class, or picked families; both parents by default, or the main parent only) → review and edit every draft → send a sample to the proprietress → send. Messages go one at a time through Evolution API and are logged under *History*.

**📄 Results** (super admins, or an administrator with the finance duty), **family by family**: every family with at least one result **ready**, the children ready and those **to follow**. A result is ready when it has every mark, the child's details (photo, reg. no, family, parents' WhatsApp), the comment and the behaviour ratings. Preview each message, send a sample to the proprietress (a family with several children or one to follow, when there is one), then **Send**: each family gets **one** *Results ready* message with the result sheet PDF of **every** ready child, mother first, then father, each greeted by name. Children whose results are not ready yet are named (`{{pending_note}}`: *Ada's result is not ready yet. We will send it to you as soon as it is ready.*); once ready, the family appears again and gets a follow-up message with those sheets. *Waiting for results* lists families with nothing ready yet. Sends are spaced by **random pauses** (35–95 s between families, 6–18 s between the two parents) so the school's number is not flagged; keep the page open, and *Stop* any time. Each result is logged (`result_notices`) so it is never sent twice.

Placeholders: `{{children_results}}` (*Emmanuel (Nursery 2) and Ada (Primary 3)*), `{{result_word}}` (result / results), `{{sheet_word}}` (result sheet / result sheets), `{{pending_note}}`.

The family's **first** results message of the term also carries the fee policy and the credit score part (a follow-up message leaves it out):
* `{{looking_ahead}}` — *Looking ahead to Second Term*: the resumption date and the fee policy (60% before resumption, the balance by the end of the first month, with the dates).
* `{{credit_thanks}}` — only for families that paid a term in full before resumption and have a Good or Excellent score: thanks them and says they have a good credit score (never the number).
* `{{credit_intro}}` — introduces the score: a high score through timely payments earns priority and grace should a difficulty arise; paying in full before resumption scores highest, paying on policy keeps a good score, any payment outside the policy lowers it. Nothing in it reads as if paying during the exams were allowed.
* `{{credit_nudge}}` — only while the fees term is owed: before resumption, at least 60% before resumption and the balance by the end of the first month (or, with 60% already paid, the balance by then); after resumption, the balance by the end of the first month; after that, that the balance was due and should be paid as soon as possible.

## Families & staff

For super admins only (*☰ → Families & staff*). Every family with both parents' names and numbers (📞 call or WhatsApp from the card) and its children by class; search by parent, child or number, or pick a class. Parents' details are edited here; a child's own details stay with the class teacher.

* **A family that leaves**: *This family has left the school…* with the date and a reason. It moves to *Left the school*: its children leave the class lists, it is left out of messages to all families (it still gets *owing* reminders), and names, numbers and payments stay. *Back at school* brings the same children back.
* **Staff**: everyone with an account, their phone, what they teach and their duties. *This person has left the school…* takes away their classes, subjects and duties (so they no longer see any pupil) and keeps their name and number under *Staff who left*. Super admins cannot be marked.
* Every list downloads as a **PDF** or a **CSV** for Excel.

## Letters & documents

For administrators. **＋ New document** starts from a template; each one previews as you type, downloads as a PDF for printing, or (super admins and finance staff) goes on WhatsApp to a family, the proprietress or any number.

* **Letter** — free text on the letterhead (or drafted by Gemini).
* **Transfer certificate** — pick the child: name, sex, date of birth (also written in words), parents, reg. no., class, next class and the fees position fill in; add admission date, reason for leaving, conduct and remarks. Numbered TC/<year>/<nnn> (never reused), framed, with the crest watermark of the result sheets, the passport photo, and signature lines for the class/form teacher and the proprietress plus a place for the school stamp.

Documents save by themselves when sent. A sent document shows *Sent ✓* with when and to whom, and every PDF that goes out on WhatsApp keeps a copy in the private `finance` bucket (`sent/…`). Only a super admin can delete a document or those copies.

New templates go in `app/src/lib/docTemplates.js`. *School PDFs* holds files to attach to messages (newsletter, fee schedules…).

## Architecture

```
app/                       React + Vite single-page app (static hosting)
  public/templates/*.docx  result sheets prepared from the school's Word files
  src/lib/grading.js       grading scheme, totals, positions, class average (unit-tested)
  src/lib/docx.js          fills a template in the browser (JSZip)
  src/lib/pdf.js           PDFs on the letterhead: letters, fees breakdowns, result sheets, lists (pdfmake)
  src/lib/fees.js          fee arithmetic: bill, discounts (schedule + extra), last-term outstanding, 60% rule, follow-up order (unit-tested)
  src/lib/credit.js        parent credit score and which actions it allows (unit-tested)
  src/lib/messages.js      message templates and placeholders (unit-tested)
  src/lib/photo.js         passport crop
supabase/migrations/       schema, row-level security, reference data
supabase/functions/import-drive-photo/   fetches a Drive photo, crops to passport size, stores it
supabase/functions/whatsapp/             Evolution API webhook + sending, Gemini, payment confirmation links
scripts/prepare_templates.py             turns the school's .docx into fill-in templates
scripts/build_seed.py                    fees-ledger snapshot -> seed SQL (data kept out of git)
scripts/make_letterhead.py               letterhead images for PDFs (letters: scripts/letterhead-band.png; result sheets: the Word result template's own swoosh and crest)
```

**Supabase project:** `uniquestar` (`yudxtsirkpmhneyfjkyi`, eu-west-2).

### Security model
* Teachers sign up, then add the classes they teach (whole class or chosen subjects) and wait for a super admin to approve each one.
* A super admin can also **add a teacher** (Admin → Teachers → *＋ Add a teacher*, through the `staff` function, JWT on): name as it prints on result sheets, phone, and optionally an email. With an email the teacher signs in with a temporary password or *Forgot password*; without one the account has no login (`profiles.can_sign_in = false`) but can be given classes and prints on result sheets, and gets a login later (*Give a login*). Tapping a teacher in Admin → Teachers also lets a super admin **change the name** that prints as TEACHER on the class's result sheets.
* Row-level security: class teachers manage children, parents and comments for their classes; subject teachers see the class list and write marks only for their subjects; fees and parent messages are visible only to financial administrators and super admins (`has_role('finance')` is false for a general admin), photos are managed by digital administrators, subject lists by heads of section. General admins see every class and the letters; classes, terms, teacher approvals, staff duties and families/staff who left are changed only by super admins (`is_super_admin()`).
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
| Crèche, Pre-Nursery | `pre_nursery` | CA (letter), Exams (letter), Comments (a sentence per subject); Total grade |
| Nursery 1, Nursery 2, Transition | `nursery` | CA1, CA2, Exams, Total, Grade, Position |
| Grade 1–5 | `jss` layout* | same |
| JSS 1–3 | `jss` | same |
| SS 1–3 | `ss` | same |

\*No Grade template was supplied, so Grade classes use the JSS layout. Their subjects: Mathematics, English, Basic Science and Technology, Social Studies, Cultural and Creative Arts, PHE, CRS, Computer Studies, Pre-Vocational Studies, Nigerian History, Diction (heads of section can edit). Only subjects with scores print on a child's sheet, so SS electives can stay in the list.

## Running locally

```bash
cd app
npm install
npm run dev      # http://localhost:5173
npm test         # grading + template unit tests
npm run build    # static site in app/dist
```

Optional `app/.env` overrides: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

## WhatsApp and Gemini set-up

The `whatsapp` function is deployed with JWT verification off (it checks every caller itself: staff login, the confirmation-link token, or the webhook secret). Function secrets (Supabase → Edge Functions → Secrets):

| Secret | |
| --- | --- |
| `EVOLUTION_API_URL` | Evolution API server address |
| `EVOLUTION_API_KEY` | its API key |
| `EVOLUTION_INSTANCE` | the instance name, `Unique Star` (defaults to `uniquestar`; no other instance is allowed — case, spaces and dashes are ignored) |
| `GEMINI_API_KEY` | Google AI Studio key |
| `GEMINI_MODEL` | optional, defaults to `gemini-flash-latest` |

Then, signed in as an admin: **Finance → Settings → Send incoming messages to the app** (registers the webhook with Evolution), check the proprietress's number, bank details, resumption/pay-off dates and the app's web address (used in the confirmation link). Upload the newsletter and fee schedules under **Letters & documents → School PDFs** so message types can attach them. Settings and fees data live only in Supabase, not in git.

## Importing photos
Either:
1. **From Drive** — temporarily share the class photo folders as *Anyone with the link – Viewer*, then press **Import Drive photos** (Manage class) or **Import all Drive photos** (Admin). Un-share afterwards. Or
2. **Upload** — download the Drive folder, then use **Manage class → Upload photos** and select the files; they are matched to children by file name and cropped automatically.

Each photo can be re-cropped from the child's page (**Adjust crop**).

## Sign-up emails
Supabase's built-in email service is rate-limited (a few emails per hour). Before inviting all teachers, either add an SMTP provider (Supabase → Authentication → Emails → SMTP) or turn off *Confirm email* (Authentication → Sign In / Providers → Email) — admin approval of each class already gates access.
