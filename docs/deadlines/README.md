# Conference deadlines

`/deadlines` is a venue-centered schedule for the lab's core Computer Vision, Machine Learning / AI, LLM / NLP, and Robotics venues.

## Data source

Edit `content/deadlines/venues.json`. Every venue has a direct official CFP URL, event details, a status, and zero or more milestones. A missing milestone is intentional: it means the next CFP has not published that date yet.

Use the `event` object to show the conference period, city/country, and the specific convention venue. Use `Venue TBA` when the organiser has announced the host city but not the building. Keep `source_url` pointed to the official event page.

```json
{
  "event": {
    "dates": "June 20–24, 2027",
    "location": "Seattle, WA, USA",
    "venue": "Venue TBA",
    "source_url": "https://example.org/official-event",
    "status": "official"
  }
}
```

Each milestone stores the official instant with its timezone. Use a full ISO 8601 value with an offset; for Anywhere on Earth, use `-12:00`.

```json
{
  "id": "paper",
  "label": "Paper deadline",
  "short_label": "Paper",
  "kind": "paper",
  "deadline_at": "2026-09-25T23:59:00-12:00",
  "timezone_label": "AoE",
  "status": "verified"
}
```

Do not add a date by extrapolating from a previous year. Use `awaiting_cfp` until a current official CFP publishes it, then set the venue to `verified`, update `source_checked_at`, and add the official date.

## Commands

```bash
npm run deadlines:validate
npm run deadlines:sync
npm run deadlines:refresh
```

`deadlines:sync` validates the source file and creates `src/generated/deadlines.generated.json` for the site. `deadlines:refresh` additionally checks every official CFP URL, records a source-health result in that generated file, confirms configured evidence text for verified venues, and applies a configured venue-specific date extractor when it can prove a current official date.

The deployment workflow runs the source check once each day at 02:17 UTC. The published site calculates the countdown in the visitor's browser, so the remaining time updates every second without waiting for another deployment.

## Adding a source parser

Official CFP formats differ widely. The initial automation parses the stable WACV and ICLR formats and monitors the remaining official sources. When another venue's current CFP format is stable, add a `source_parser` to its milestone, validate its output against the source, and retain the previous verified date if the parser cannot prove a replacement value. This avoids silently publishing an incorrect deadline after a conference site redesign.

A milestone's `source_parser` can also set `url` to read that date from another official page instead of the venue's CFP page. The *ACL venues (ACL, EMNLP, NAACL, EACL, AACL, COLING) read their ARR submission and commitment dates from the ARR dates page (`https://aclrollingreview.org/dates`), matched by the venue row such as `\bNAACL\s+2027`; when a venue moves to its next edition, these rows are dropped and the same dates are read from the venue's own page. Each such page is fetched once per refresh.

## Automatic schedule discovery

`npm run deadlines:discover` runs daily in `.github/workflows/deadlines-discover.yml` and keeps venue configurations current without manual edits. When something changed, it commits to main and starts the deploy workflow:

- **Next edition:** once every date of a venue has passed, the next edition is looked up. For a URL with the year in it (`/2026/` → `/2027/`, `2026.aclweb.org` → `2027.aclweb.org`) the next year's URL is tried; a page that keeps one address for every edition (`wacv.thecvf.com`) is re-read. If that address does not open, a link to the next edition is looked for on the venue's known pages (`bmva.org/bmvc` links `bmvc2027.bmva.org`), and a home page's own dates page is followed. If it lists a future paper deadline, the venue moves to it (a year in the venue's name moves too), with its event dates and location. When the current event is over and the next site gives its event dates but its deadlines are still "TBC", the venue moves without deadlines, which are read on the day they appear.
- **Changed labels:** when some of a venue's parsers stop matching its page, those dates are found by keyword (submission, rebuttal, decision, camera-ready, ...) and exact parsers are generated for the labels the page now uses; working parsers are left alone. A date that already passed is corrected only when the page's new value is close to the old one (an extension), so a later date of another track is never taken for it.
- **Dates announced later:** a submission opening, or a row that was "TBA" (reviews, rebuttal, commitment, decision), is added on the day the page gives its date. Camera-ready dates are not added this way.

How pages are read:

- Labels on either side of a date: `Paper Submission: Mar 11 '27` or `Sep 16, 2026 (23:59 PST): Contributed paper submission`. The colons on the page decide the side; without colons both readings are tried.
- Dates as `Mar 11 '27`, `March 11, 2027`, `11 March 2027`, and periods (`May 5-12, 2027`, `20 - 24 Nov 2026`, `Aug 5 - Sept 9, 2026`).
- What the date stands for: submission openings, review releases and rebuttal periods are shown when they **begin** (00:00), so authors can prepare; abstract, paper, supplementary and camera-ready dates are shown when they **close** (23:59, a period's last day). Reviews and a rebuttal that begin on the same day share one row.
- Names: a first step before the paper is either "Abstract" (including MICCAI's "intention to submit") or "Registration" (including ICCV's "enrollment").
- Location: the "held/takes place … in City, Country" sentence or the page title of the dates page, the edition's home page, or the venue/travel/about pages they link; when only the venue is named ("held at Barceló Maya Riviera"), it is looked up on OpenStreetMap and used only if the result has exactly that name. Country names follow `src/utils/countryCodes.js`, which every bundled flag covers.

Checks before anything is published:

- a generated parser must read back the same date; other tracks (workshops, Nectar/Blue Sky tracks, ...) are skipped
- the dates must follow the usual cycle order (abstract ≤ paper ≤ reviews/rebuttal ≤ decision ≤ camera-ready); a date that breaks it, such as a typo on the page (MICCAI 2027 lists its rebuttal as "May 7-13, 2026"), is left out and named in the report rather than rejecting the venue
- a changed label is not repaired if the new reading disagrees with dates that still read correctly
- content validation and a full static build must pass

The workflow then commits the change to `main` and the next deploy publishes it. What it changed, dates it left out, and venues it could not resolve are listed in the run summary and the commit message.
