# RxCount

Count pharmacy inventory with a phone camera. An installable web app for Android (it also runs on iPhone and
desktop browsers) that keeps every count on the device first and syncs to one shared Supabase database.

| Tab | What it does |
| --- | --- |
| **Scan** | Scan a package's 2D DataMatrix or UPC. The NDC, lot and expiry come from the barcode and the drug name from RxNorm and the FDA NDC directory. Enter the quantity, save, and the camera reopens for the next package. An NDC or drug name can be typed instead. |
| **Tablets** | Photograph loose tablets on a tray. The app puts a dot on each one and shows the count; tap to add or remove dots. Several trays can be added into one count. Runs on the phone; the photo is not uploaded. |
| **Photo** | Photograph a shelf, bin or label with no barcode. Claude lists what it can read with an estimated quantity; each line is checked and confirmed by a person before it is saved. Needs the shared database. |
| **Review** | Totals by location, drug, lot and expiry, with expired and soon-to-expire flags, a filter, CSV export and sync status. |
| **Setup** | Start or switch counts, set the counter's name, sign in. |

Entries are never edited or deleted. A mistake is voided (it stays in the record, crossed out) and counted again.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # barcode parsing, tablet counting, totals, sync
npm run build      # static site in dist/
```

A phone only allows the camera on an `https://` address, so to try it on a phone, host `dist/` somewhere with
HTTPS (GitHub Pages, Netlify, Cloudflare Pages, Supabase Storage, your hospital's web server). Then open it in
Chrome on Android and choose **Add to Home screen**.

Without the settings below the app works on one device with CSV export, which is enough to try the counting.

## Connect Supabase

1. Create a project at supabase.com.
2. Run every file in `supabase/migrations/` in order in the SQL editor (or `supabase db push` with the CLI).
3. In Authentication, turn off public sign-ups and add a user for each person who counts.
4. Put each person on the staff list. An account that is not on it can read and write nothing. The first
   account is added automatically; for the others, in the SQL editor:
   `insert into public.staff (user_id, note) select id, 'Name' from auth.users where email = 'them@example.org';`
5. Copy `.env.example` to `.env` and fill in the project URL and the anon public key, then rebuild.

The anon key is meant to be public; the row-level security rules in the migration are what protect the data.
Only signed-in users can read or write, nobody can delete, and a count entry can only be voided, not changed.

### Photo identification

The Photo tab calls a Supabase Edge Function that holds the Anthropic API key, so the key is never on a phone.

```bash
supabase functions deploy identify
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
```

Photos are sent to Anthropic's API to be read. Keep patient labels out of the frame, and check your
organisation's policy before using this on anything that could show patient information.

## Data

- `count_sessions`: one inventory event (annual count, weekly fridge check).
- `locations`: where things are counted.
- `items`: what the app has learned about each NDC.
- `count_entries`: one row per thing counted: who, when, where, NDC or description, lot, expiry, quantity,
  unit (`package` or `each`) and method (`scan`, `manual`, `pill_count`, `photo_ai`).
- `session_totals`: a view that adds up the entries that are not voided.

## Limits

- A counting aid, not a system of record. It does not compare against expected on-hand quantities yet.
- Tablet counting needs one layer of tablets on a plain, contrasting tray. Touching tablets are counted by
  size and marked orange for checking. Clear capsules and tablets the same colour as the tray will be missed.
- Photo quantities are estimates and are saved with a note saying so.
- An NDC scanned with no connection, and not seen before on that phone, is saved as its digits and is not
  matched to a drug name later.
- Controlled-substance counts still need whatever your policy requires (double count, witness, perpetual log).

## Crash carts: rapid scan and a posted list

1. Add the cart as a location ("Crash cart 3 West") and tick **Rapid scan** on the Scan tab.
2. Scan each item's 2D barcode. Each read is saved at once with its lot and expiry, as one package, and the
   camera stays open for the next. The last item scanned is shown with its lot and date, in red if expired.
   **+1** adds another package with the same barcode. A linear barcode, which has no lot or expiry, stops the
   run so they can be read from the label or typed.
3. On Review, choose the cart and tap **Printable lot and expiry list**. It lists every medication with lot,
   expiry and quantity, soonest expiry first, with the first date anything expires in a box at the top and
   lines for who checked it, the date, the lock or seal number and a signature. Print it or save it as a PDF.

The list shows what was scanned in the current count, so start a new count each time the cart is rechecked.
Compare the layout with what your policy and state board require before relying on it.

## Lot and expiry from the camera

A 2D DataMatrix barcode carries the lot and expiry, so scanning one fills both in exactly. For packages with
only a linear barcode, or none, the entry form has **Read lot and expiry with the camera**. Point the camera
at the printed lot and date: there is no shutter. Each frame is read on the phone (PP-OCR text
recognition on ONNX Runtime, about 14 MB, loaded on first use; Tesseract stands in on a browser that
cannot run it) and a value is accepted once two frames agree on it. When both
are found the reader closes by itself and fills the form. Nothing is uploaded and no API key is needed.
Scanning a barcode with no lot or expiry in it opens this reader automatically; the form says at the top
whether the lot and expiry came from the barcode, came from the label, or are still to be read.

It looks for a date after EXP / Expiry / Use by and a code after LOT / Batch, or the GS1 text `(17)` and
`(10)`. Month-and-year dates become the last day of the month.

### What it learns

The reader keeps a small profile for each manufacturer (the labeler part of the NDC) and each product, shared
between phones through the `label_profiles` table. It is a set of counts, not a trained model:

- **Lot format.** Every lot confirmed by a 2D barcode or saved after a label read adds to the shapes known for
  that manufacturer ("two letters, four digits"). Once a shape has been seen twice, look-alike characters in a
  reading are corrected to fit it (`BO158` becomes `B0158`), and a lot printed with no "LOT" beside it can be
  found by its shape.
- **Date order.** A date such as 05/06/27 is left blank the first time. When you enter the right date and
  save, the manufacturer is recorded as month-first or day-first and the next such date is filled in.
- **Unlabelled dates.** If a manufacturer prints the expiry with no "EXP", that is learned from the first
  label you correct, and after that a lone date on its labels is used.
- **Score.** Setup shows how many labels have been read and what share needed no correction, recent against
  the first ones, so you can see whether it is improving.

Whatever the reader changes because of something learned is stated under the fields. It struggles with
embossed, dot-matrix or curved print, and learning does not fix print it cannot see.

## Bins and PAR

The Bins tab holds the list of places stock is kept: a pocket in a fridge, a bin on a cart. Each bin has a
code as written on the shelf (`03-04-02`), what is kept in it, a PAR (the amount to keep on hand), the unit
PAR is counted in, and optionally the item number from the bin's own label.

- **Add a bin** for one, or **Paste a list** to bring in many from a spreadsheet: one bin per line, as
  code, contents, PAR, unit, item number. With a heading row the columns can be in any order (a
  "Shelf-Bin-Pocket / Generic / Brand" pocket list works as it is). A code already on the list is updated.
- **Print labels** makes a sheet of labels, each with a QR code that carries the bin's id. **Scan a bin
  label** finds the bin by it.
- A bin is never deleted. Taking it off the list marks it inactive.

### Adding bins from their labels

**Add bins from their labels** opens the camera with a box on it. Put one bin's label inside the box and the
phone reads it into a new bin: the contents ("0.45% SODIUM CHLORIDE 1000ML"), the item number ("1549997") and
the PAR if it is printed ("PAR: 4"). Nothing is saved until you tap **Use this label**, check each line and
save; then the camera opens again for the next bin. The bin code is the item number, or the next free
`BIN-001` number when the label has none, and can be changed. A label that matches a bin already on the list
is pointed out instead of being added twice. The reading is done on the phone; no picture is sent anywhere.

A label that only says where the bin is ("V-02-01-XX") becomes the bin code, and words from the packages
behind it are left out. The app then asks for the medication: scan the barcode on one package from the bin,
or type its NDC or name. The drug's name and strength become the bin's contents and its NDC goes in the note.

### Lot, expiry and how many in each box

A bin can also carry the **lot** and **expiry** of what is in it, and **how many are in each** box (or bag,
case, pack). A square 2D barcode scanned when the medication is added fills the lot and expiry; otherwise type
them, or use **Read lot and expiry with the camera**. With 10 in each box, a count of 36 boxes is also shown
as 360 in all. These need `supabase/migrations/0009_bin_stock.sql` before they can sync.

### Teaching the estimate

Photograph the bin, then type the number you counted and save. The photo and your count are kept together as
a teaching example for that bin. They are stored on the phone first, and sent once you are signed in and the
database has migrations 0007 to 0009; the Bins tab says how many are still waiting.

### A shelf or drawer with several pockets

Some places hold more than one product: a divided fridge bin, a crash-cart drawer, a tray. **Add a shelf with
several pockets** takes the shelf's code ("02-01", "A-19") and one photo of the whole shelf from above. On
the photo, drag a box round each pocket, one product in each box; every box becomes a numbered pocket.
**Read what is in the unnamed boxes** has the server name the product inside each box, or type the names.
Check each name and strength against the shelf and set each PAR. A pocket is a bin of its own whose code is
the shelf's code, a slash and a number ("02-01/3"), so it has its own count, PAR and line on the stock page
and the reorder list.

**Count from one photo**, on the shelf's heading in the bin list, photographs the shelf and lays the boxes
from last time over the new photo. Redraw any that are off, then **Count the pockets in this photo**: the
photo is sent with the numbered boxes drawn on it, and every pocket gets an estimate with its range. A number
left as the photo gave it is saved as an estimate; a number you type is saved as counted by hand; a pocket
left blank is not saved. A photo with numbers counted by hand is kept, boxes and all, as a teaching example
for that shelf, and the next estimates of the same shelf are shown the three newest.

Setup: run `supabase/migrations/0011_pocket_edges.sql` (the drawn edges will not sync without it) and
redeploy the `identify` function.

### Counting a bin

Tap a bin, or **Scan a bin to count** and point the camera at the bin. It is found by the square code the
app printed, or by the bin's own label, which is read on the phone and matched against the bin list: by the
item number on it, by the bin code, or by the name of what it holds (every amount in the name, such as
"0.45%" and "1000 mL", must be on the label). When more than one bin fits, as when several labels are in
view, the camera offers them to tap. Photograph the one bin from above and the app
shows an estimate with a range ("About 14 bags, could be 12 to 18") and what it was based on. Accept it,
or count the bin, type the number and tick **I counted them myself**. Skipping the photo and typing the
count works too, and is all there is without a sign-in or a connection.

The newest count of a bin is what is on hand, and the list shows it against PAR. A bin is below PAR when
fewer than PAR are on hand. A photo estimate decides that only when its whole range is on one side of PAR;
when the range reaches both sides the bin is marked "check" until someone counts it.

A photo that a person then counted by hand is kept as an example for that bin: each new estimate
of the same bin is shown its three newest examples. These photos with their hand counts are also the record of how good the
estimates are.

### In stock

**In stock**, on the Bins tab, is the page for a pharmacist at a desk: every bin with what is on hand (and the
total when a box holds several), PAR, status, lot, expiry and when it was last counted and by whom. The four
figures at the top (bins, below PAR, expired or within 90 days, not counted in 7 days) filter the table when
tapped; the box finds a drug, bin, item number or lot; **CSV** exports what is shown. Signed in, it shows
every phone's counts once the database has migrations 0007 to 0009; signed out, only this device's.

On a computer the app opens on this page, and the address ending in `#stock` opens it anywhere, so it can be
kept as a bookmark. A pharmacist signs in on the page itself and never needs the counting screens; left open,
it fetches new counts every five minutes. **Counting app** leads to the rest.

**View-only accounts.** After `supabase/migrations/0010_view_only.sql`, an account marked view-only sees only
this page and the reorder list, and the database refuses anything it tries to add or change:
`update public.staff set view_only = true where user_id = (select id from auth.users where email = 'them@example.org');`

### Reorder list

**Reorder list** on the Bins tab shows every bin below PAR with what is on hand, its PAR and how many bring
it back up to PAR. Below that come the bins a photo estimate could not settle (count these by hand) and the
bins with no count in the chosen period: the last day, 7 days (the default), 30 days, or any time. An older
count says what was there then, not what to order now. Bins with no PAR are left off. The list can be
limited to one location, printed or saved as a PDF, and exported as a CSV file.

The estimate is made by the same Edge Function as the Photo tab, with Claude Opus 5.6 (a few cents a
photo; the model needs 30-day data retention on the Anthropic account). To use another model:
`supabase secrets set BIN_COUNT_MODEL=claude-haiku-5-5`. If the model's safety checks decline a photo, the
request is retried on the model Anthropic recommends (the `fallbacks` parameter).

Setup: run `supabase/migrations/0007_bins.sql` and `0008_bin_counts.sql`, then redeploy the function
(`supabase functions deploy identify`). Until the migrations are run, bins and their counts stay on the phone
that made them, and counting and sync carry on as before. Until the function is redeployed, a bin photo is
read by the Photo tab's reader: only what is visible is counted, with no upper end to the range.

## Teaching the photo reader

Photo estimates improve when the reader has seen known amounts from your own shelves. On the Photo tab choose
**Teach it**, photograph something you have counted by hand, and enter what it is, the amount, and optionally
how it is arranged ("5 across, 3 rows deep"). After confirming a single-product photo during a count you can
also save it as an example in one tap; if you changed the quantity it is stored as a correction.

With each new photo the server sends up to four examples: the ones whose description best matches what the
counter typed about the photo, then the newest. Nothing is fine-tuned; the examples are shown to Claude as
references, so adding or removing one takes effect on the next photo. Each example adds one image to the
request, which adds to its cost.

Setup: run `supabase/migrations/0002_quantity_examples.sql` and redeploy the function
(`supabase functions deploy identify`).
