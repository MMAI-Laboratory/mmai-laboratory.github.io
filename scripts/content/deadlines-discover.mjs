// Keeps venue configurations current without hand-editing parsers.
//
// The daily refresh (deadlines.mjs --refresh-sources) re-reads each venue's
// configured page with exact, venue-specific parsers. Those parsers stop
// working when a venue moves to its next edition (a new page URL) or renames
// its labels. This script finds such venues and rewrites their configuration:
//
//   A. Year rollover: once every date of a venue has passed, the page URL with
//      the next year (e.g. /2026/ -> /2027/) is tried, then links to the next
//      edition on the venue's known pages. The venue moves to it once it
//      lists a future paper deadline, or, after the current event is over,
//      as soon as it states the next event's dates.
//   B. Flexible reading: when a venue's parsers no longer match its page,
//      dates are found by keyword (submission, rebuttal, decision, ...) and
//      new exact parsers are generated for the labels the page now uses.
//
// Changes land in content/deadlines/venues.json and are committed to main
// (.github/workflows/deadlines-discover.yml). Anything that could not be
// resolved is listed in the report.
//
//   node scripts/content/deadlines-discover.mjs [--report <file>] [--dry-run]
//        [--input <venues.json>] [--today YYYY-MM-DD] [--only id,id]

import path from "node:path";
import { promises as fs } from "node:fs";
import { COUNTRY_ALIASES, COUNTRY_CODES } from "../../src/utils/countryCodes.js";
import {
  extractMilestones,
  normalizePageText,
  toDeadlineAt,
  validateDeadlineContent,
} from "./deadlines.mjs";

const DEFAULT_CONTENT_FILE = path.resolve("content/deadlines/venues.json");
const USER_AGENT =
  "MMAI-Lab-Deadline-Monitor/1.0 (+https://mmai-laboratory.github.io)";
const FETCH_TIMEOUT_MS = 20_000;
const PLACEHOLDER = "1970-01-01";

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const contentFile = path.resolve(argValue("--input") ?? DEFAULT_CONTENT_FILE);
const reportFile = argValue("--report");
const dryRun = args.includes("--dry-run");
const only = argValue("--only")?.split(",");
const today = argValue("--today") ?? new Date().toISOString().slice(0, 10);

const fetchHtml = async (url) => {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
};

const fetchPageText = async (url) => {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return normalizePageText(await response.text());
  } catch {
    return null;
  }
};

// ── Finding dates by keyword ──────────────────────────────────────────────

const MONTHS =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

// Each format knows how to find a date in page text and how to write a parser
// that finds the same kind of date again. A period is due on its last day
// ("text"/"parser"), but one that authors must be ready for when it begins
// (a rebuttal, reviews coming out) is read as its first day ("start").
const ORD = "(?:st|nd|rd|th)?";
const DASH = "\\s*[-\\u2013]\\s*";
const monthIndex = (name) => new Date(`${name.slice(0, 3)} 1, 2000`).getMonth();
// "Dec 28 - Jan 4, 2027" starts in 2026, a year the page does not print.
const startYear = (from, to, year) =>
  monthIndex(from) > monthIndex(to) ? String(Number(year) - 1) : null;

const DATE_FORMATS = [
  // "Aug 5 - Sept 9, 2026", "April 23rd - May 7th, 2027"
  {
    find: new RegExp(
      `\\b(${MONTHS})\\.?\\s+(\\d{1,2})${ORD}${DASH}(${MONTHS})\\.?\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})`,
      "g",
    ),
    text: (m) => `${m[3]} ${m[4]}, ${m[5]}`,
    parser: {
      match: `[A-Z][a-z]+\\.?\\s+\\d{1,2}${ORD}${DASH}([A-Z][a-z]+)\\.?\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})`,
      compose: "$1 $2, $3",
    },
    start: (m) => {
      const year = startYear(m[1], m[3], m[5]);
      return {
        text: `${m[1]} ${m[2]}, ${year ?? m[5]}`,
        parser: {
          match: `([A-Z][a-z]+)\\.?\\s+(\\d{1,2})${ORD}${DASH}[A-Z][a-z]+\\.?\\s+\\d{1,2}${ORD},?\\s+(\\d{4})`,
          compose: `$1 $2, ${year ?? "$3"}`,
        },
      };
    },
  },
  // "May 5-12, 2027"
  {
    find: new RegExp(
      `\\b(${MONTHS})\\.?\\s+(\\d{1,2})${ORD}${DASH}(\\d{1,2})${ORD},?\\s+(\\d{4})`,
      "g",
    ),
    text: (m) => `${m[1]} ${m[3]}, ${m[4]}`,
    parser: {
      match: `([A-Z][a-z]+)\\.?\\s+\\d{1,2}${ORD}${DASH}(\\d{1,2})${ORD},?\\s+(\\d{4})`,
      compose: "$1 $2, $3",
    },
    start: (m) => ({
      text: `${m[1]} ${m[2]}, ${m[4]}`,
      parser: {
        match: `([A-Z][a-z]+)\\.?\\s+(\\d{1,2})${ORD}${DASH}\\d{1,2}${ORD},?\\s+(\\d{4})`,
        compose: "$1 $2, $3",
      },
    }),
  },
  // Day-first periods: "20 - 24 Nov 2026", "28 Nov - 2 Dec 2026".
  {
    find: new RegExp(
      `\\b(\\d{1,2})${ORD}(?:\\s+(${MONTHS})\\.?)?${DASH}(\\d{1,2})${ORD}\\s+(${MONTHS})\\.?,?\\s+(\\d{4})`,
      "g",
    ),
    text: (m) => `${m[3]} ${m[4]} ${m[5]}`,
    parser: {
      match: `\\d{1,2}${ORD}(?:\\s+[A-Z][a-z]+\\.?)?${DASH}(\\d{1,2})${ORD}\\s+([A-Z][a-z]+)\\.?,?\\s+(\\d{4})`,
      compose: "$1 $2 $3",
    },
    start: (m) => {
      const year = m[2] ? startYear(m[2], m[4], m[5]) : null;
      return {
        text: `${m[1]} ${m[2] ?? m[4]} ${year ?? m[5]}`,
        parser: {
          match: m[2]
            ? `(\\d{1,2})${ORD}\\s+([A-Z][a-z]+)\\.?${DASH}\\d{1,2}${ORD}\\s+[A-Z][a-z]+\\.?,?\\s+(\\d{4})`
            : `(\\d{1,2})${ORD}${DASH}\\d{1,2}${ORD}\\s+([A-Z][a-z]+)\\.?,?\\s+(\\d{4})`,
          compose: `$1 $2 ${year ?? "$3"}`,
        },
      };
    },
  },
  {
    find: new RegExp(`\\b(${MONTHS})\\s+(\\d{1,2})\\s+'(\\d{2})`, "g"),
    text: (m) => `${m[1]} ${m[2]} '${m[3]}`,
    parser: { match: "([A-Z][a-z]{2}\\s+\\d{1,2}\\s+'\\d{2})" },
  },
  {
    find: new RegExp(
      `\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`,
      "g",
    ),
    text: (m) => `${m[1]} ${m[2]}, ${m[3]}`,
    parser: {
      match: "([A-Z][a-z]+\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})",
    },
  },
  {
    find: new RegExp(
      `\\b(\\d{1,2})\\s+(${MONTHS})\\.?,?\\s+(\\d{4})`,
      "g",
    ),
    text: (m) => `${m[1]} ${m[2]} ${m[3]}`,
    parser: { match: "(\\d{1,2}\\s+[A-Z][a-z]+\\.?,?\\s+\\d{4})" },
  },
];

// Labels for other tracks or for reviewers, attendees and organisers. The
// main paper track is what the calendar shows.
const EXCLUDED_LABEL =
  /\b(?!main\b|paper\b|research\b|conference\b)[a-z]+ track\b|nectar|dissertation|award|workshop|tutorial|demo|proposal|challenge|competition|doctoral|consortium|industry|exhibit|sponsor|visa|hotel|early[- ]bird|attendee|volunteer|travel|grant|journal|position paper|blue sky|ethics|reproducib|reviewer|area chair|\bac\b|bidding|withdraw|artifact|student|mentor|social|poster|oral|video|slides|registration opens|conference registration|author registration|openreview account/i;

// "Paper Submission Opens for Main Conference", "submission site opens for
// paper submission". Any other row that opens something is not a deadline.
const OPENS_LABEL = /\bopens?\b/i;

// `begins` marks what authors wait for: it is shown when it comes out, at the
// start of the day, while deadlines close at the end of theirs.
const KINDS = [
  {
    key: "submission-open",
    begins: true,
    test: /(?:submissions?|submission (?:site|portal|system)|openreview|cmt) (?:is |are )?opens?\b/i,
    exclude: /camera[- ]?ready|final|commitment|account/i,
    milestone: { label: "Paper submission opens", short_label: "Submission opens", kind: "open" },
  },
  {
    key: "camera-ready",
    test: /camera[- ]?ready/i,
    milestone: { label: "Camera-ready deadline", short_label: "Camera-ready", kind: "camera_ready" },
  },
  {
    // ARR venues: reviewed papers are committed to the conference.
    key: "commitment",
    // Not a news line ("Our commitment process is out").
    test: /commitment (?:deadline|date|due|after)/i,
    milestone: { label: "Commitment deadline", short_label: "Commitment", kind: "registration" },
  },
  {
    key: "supplementary",
    test: /supplementary/i,
    // "Paper Submission (Including Supplementary Material)" is the paper row.
    exclude: /includ\w*\s+(?:all\s+)?supplementary|paper submission/i,
    milestone: { label: "Supplementary material", short_label: "Supplementary", kind: "supplementary" },
  },
  {
    key: "rebuttal",
    test: /rebuttal|author response|response period/i,
    begins: /period|begins?|starts?|opens?|window|discussion/i,
    exclude: /\bends?\b/i,
    milestone: { label: "Rebuttal deadline", short_label: "Rebuttal", kind: "review" },
    beginsLabel: "Rebuttal begins",
  },
  {
    key: "reviews",
    test: /reviews? (?:are )?(?:released|release|available)|meta[- ]?reviews?/i,
    begins: true,
    exclude: /commitment/i,
    milestone: { label: "Reviews released", short_label: "Reviews", kind: "review" },
  },
  {
    key: "decision",
    test: /decision|notification|acceptance/i,
    milestone: { label: "Final decisions", short_label: "Decision", kind: "decision" },
  },
  {
    key: "abstract",
    // MICCAI's "intention to submit" is its abstract registration.
    test: /abstract|intention/i,
    milestone: { label: "Abstract submission", short_label: "Abstract", kind: "abstract" },
  },
  {
    key: "registration",
    test: /enrol?lment|paper registration/i,
    milestone: { label: "Paper registration", short_label: "Registration", kind: "registration" },
  },
  {
    key: "paper",
    test: /submission|paper deadline|papers? due/i,
    exclude: /camera[- ]?ready|final|rebuttal/i,
    milestone: { label: "Paper submission", short_label: "Paper", kind: "paper" },
  },
];

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LEADING_NOISE =
  /^(?:|\d{1,2}:\d{2}|\d{1,4}|-|–|pst|pdt|pt|aoe|utc[+-]?\d*|gmt|pacific|standard|daylight|time|anywhere|on|earth|eod|[a-z]+day|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i;

const UNDATED = /\b(?:to be (?:announced|confirmed|determined)|TB[ACD])\b/i;

// Every date in the page with the few words in front of it.
const findDatedLabels = (text) => {
  const hits = [];
  DATE_FORMATS.forEach((format, formatIndex) => {
    for (const match of text.matchAll(format.find)) {
      const start = match.index;
      if (hits.some((hit) => start < hit.end && start + match[0].length > hit.start)) {
        continue; // an earlier format (e.g. a range) already covers it
      }
      const dateText = format.text(match);
      if (!toDeadlineAt(dateText, "AoE")) continue;
      hits.push({ start, end: start + match[0].length, dateText, formatIndex, match });
    }
  });
  hits.sort((a, b) => a.start - b.start);

  return hits.map((hit, index) => {
    const previousEnd = index > 0 ? hits[index - 1].end : 0;
    // The label is what sits between the previous date and this one, minus a
    // leading weekday or trailing punctuation ("Thursday, February 25, 2027").
    const raw = text
      .slice(Math.max(previousEnd, hit.start - 120), hit.start)
      .replace(/\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s*$/i, "")
      .replace(/[\s:|–-]+$/, "")
      .trim();
    // "Camera-ready deadline To be announced Conference May 3-6": the row
    // without a date yet must not take the next row's.
    const words = raw.split(UNDATED).at(-1).split(/\s+/).filter(Boolean);
    const after = text.slice(hit.end, hit.end + 40);
    // Some pages print the date first ("Sep 16, 2026 (23:59 PST): Contributed
    // paper submission deadline"), so the text up to the next date is kept too.
    const nextStart = index + 1 < hits.length ? hits[index + 1].start : text.length;
    const afterWords = text
      .slice(hit.end, Math.min(nextStart, hit.end + 200))
      .split(UNDATED)[0]
      .split(/\s+/)
      .filter(Boolean);
    // Times, time zones and repeated date parts in front of the label
    // ("(23:59 PST):", "23:59 Pacific Standard Time (PST) 11 Thursday
    // February 2027") are not part of it.
    while (afterWords.length && LEADING_NOISE.test(afterWords[0].replace(/[()[\],:;.]/g, ""))) {
      afterWords.shift();
    }
    const colonAfter = /^\s*(?:\([^)]{0,40}\))?\s*:/.test(text.slice(hit.end, hit.end + 50));
    const colonBefore = /[:|]\s*(?:[A-Z][a-z]+day,?\s*)?$/.test(text.slice(Math.max(0, hit.start - 15), hit.start));
    return { ...hit, words, after, afterWords, colonAfter, colonBefore };
  });
};

// Any date in any supported format, without capture groups: a parser for a
// date-first page must not run past another date to reach its label.
const ANY_DATE = DATE_FORMATS.map((format) =>
  format.find.source.replace(/\((?!\?)/g, "(?:"),
).join("|");

const timezoneFor = (hit, pageText) => {
  const near = `${hit.words.slice(-4).join(" ")} ${hit.after}`;
  if (/anywhere on earth|\baoe\b|utc\s*-\s*12/i.test(near)) return ["AoE", "AoE"];
  if (/\b(pst|pdt|pt|pacific)\b/i.test(near)) return ["America/Los_Angeles", "PT"];
  if (/anywhere on earth|\baoe\b/i.test(pageText)) return ["AoE", "AoE"];
  if (/23:59 (?:gmt|utc)\b(?!\s*[-+])/i.test(pageText)) return ["GMT", "GMT"];
  if (/pacific (standard |daylight )?time/i.test(pageText)) {
    return ["America/Los_Angeles", "PT"];
  }
  return ["AoE", "AoE"];
};

// Picks one date per kind from the main track and writes an exact parser for
// the label the page uses, so the daily refresh can follow it from now on.
// `orientation` says where a date's label sits: "before" it ("Submission
// Deadline Mar 11 '27") or "after" it ("Sep 16, 2026: Paper submission").
const isExcluded = (label) =>
  // "Author response and author-reviewer discussion" is an author's date.
  EXCLUDED_LABEL.test(label.replace(/author[- ]reviewer/gi, "author"));

const labelText = (hit, orientation) =>
  orientation === "before"
    ? hit.words.slice(-8).join(" ")
    : hit.afterWords.slice(0, 8).join(" ");

const labelCandidates = (hit, orientation, kind) => {
  if (orientation === "before") {
    const sizes = [];
    // One word ("Notification:") is enough when it reads back this date.
    for (let size = 1; size <= Math.min(8, hit.words.length); size += 1) {
      sizes.push(hit.words.slice(-size));
    }
    return sizes;
  }
  // The label starts right after the date: grow it until it holds the keyword.
  const sizes = [];
  for (let size = 1; size <= Math.min(8, hit.afterWords.length); size += 1) {
    sizes.push(hit.afterWords.slice(0, size));
  }
  return sizes.filter((words) => kind.test.test(words.join(" ")));
};

export const discoverOriented = (pageText, cfpUrl, orientation) => {
  const hits = findDatedLabels(pageText);
  const chosen = new Map();

  for (const kind of KINDS) {
    const candidates = hits.filter((hit) => {
      const label = labelText(hit, orientation);
      if (!kind.test.test(label) || isExcluded(label)) return false;
      if (kind.exclude?.test(label)) return false;
      if (!kind.begins && OPENS_LABEL.test(label)) return false;
      // A label already claimed by a more specific kind (camera-ready,
      // rebuttal, ...) is not reused for a broader one.
      return ![...chosen.values()].some((other) => other.hit === hit);
    });
    if (!candidates.length) continue;
    // On a "date: label" page, a date inside a sentence ("Submissions are
    // due by September 15") loses to a row of the dates table.
    const anchored = candidates.filter((hit) =>
      orientation === "after" ? hit.colonAfter : hit.colonBefore,
    );
    if (anchored.length) candidates.splice(0, candidates.length, ...anchored);
    let pick = candidates[0];
    if (kind.key === "rebuttal") {
      // The period's own row says when it begins; a "due" row does not.
      pick =
        candidates.find((hit) => DATE_FORMATS[hit.formatIndex].start) ??
        candidates.find((hit) => kind.begins.test(labelText(hit, orientation))) ??
        pick;
    }
    if (kind.key === "camera-ready") {
      pick = candidates.find((hit) => !/early/i.test(labelText(hit, orientation))) ?? pick;
    }
    if (kind.key === "decision") {
      const text = (hit) => labelText(hit, orientation);
      pick =
        candidates.find((hit) => /final/i.test(text(hit))) ??
        candidates.find(
          (hit) => !/first[- ]stage|phase 1|early|desk|summary/i.test(text(hit)),
        ) ??
        candidates[0];
    }
    chosen.set(kind.key, { kind, hit: pick });
  }

  const milestones = [];
  for (const [key, { kind, hit }] of chosen) {
    const format = DATE_FORMATS[hit.formatIndex];
    const [timezone, timezoneLabel] = timezoneFor(hit, pageText);
    const begins =
      kind.begins === true ||
      Boolean(kind.begins && (format.start || kind.begins.test(labelText(hit, orientation))));
    // "EOD on May 6: Reviews released" comes out at the end of that day.
    const endOfDay = /\b(?:EOD|end of (?:the )?day)(?: on| of)?$/i.test(hit.words.slice(-4).join(" "));
    const time = begins && !endOfDay ? "00:00" : "23:59";
    const { text: dateText, parser } =
      begins && format.start
        ? format.start(hit.match)
        : { text: hit.dateText, parser: format.parser };
    const deadlineAt = toDeadlineAt(dateText, timezone, time);
    if (!deadlineAt) continue;

    // Try labels until the parser finds exactly this date again:
    // "Submission Deadline" alone would also match the earlier "Abstract
    // Submission Deadline" row.
    for (const labelWords of labelCandidates(hit, orientation, kind)) {
      if (!kind.test.test(labelWords.join(" "))) continue;
      const label = labelWords.map(escapeRegex).join("\\s+");
      const match =
        orientation === "before"
          ? `${label}\\s*[:|]?\\s*(?:[A-Z][a-z]+day,?\\s*)?${parser.match}`
          : `${parser.match}(?:(?!${ANY_DATE})[\\s\\S]){0,200}?${label}`;
      const milestone = {
        id: key,
        ...kind.milestone,
        ...(begins && kind.beginsLabel ? { label: kind.beginsLabel } : {}),
        deadline_at: deadlineAt,
        timezone_label: timezoneLabel,
        status: "verified",
        source_parser: {
          match,
          timezone,
          ...(parser.compose ? { compose: parser.compose } : {}),
          ...(time !== "23:59" ? { time } : {}),
        },
        _found: labelWords.join(" "),
      };
      const check = extractMilestones(
        { cfp_url: cfpUrl, milestones: [milestone] },
        { [cfpUrl]: pageText },
      );
      if (check.extracted[key] === deadlineAt) {
        milestones.push(milestone);
        break;
      }
    }
  }
  // Reviews usually come out the day the rebuttal begins: one row says both.
  const reviews = milestones.find((m) => m.id === "reviews");
  const rebuttal = milestones.find((m) => m.id === "rebuttal");
  if (reviews && reviews.deadline_at === rebuttal?.deadline_at) {
    reviews.label = "Reviews released / rebuttal begins";
    milestones.splice(milestones.indexOf(rebuttal), 1);
  }
  return milestones.sort((a, b) => a.deadline_at.localeCompare(b.deadline_at));
};

// The largest set of dates that follows the cycle order and keeps the paper
// deadline. Drops a date the page got wrong (MICCAI 2027 lists its rebuttal
// as "May 7-13, 2026") or an off-cycle branch, instead of rejecting the page.
const plausibleSubset = (milestones) => {
  if (isPlausible(milestones)) return milestones;
  const hasPaper = milestones.some((m) => m.id === "paper");
  let best = [];
  for (let mask = 1; mask < 1 << milestones.length; mask += 1) {
    const subset = milestones.filter((_, index) => mask & (1 << index));
    if (subset.length <= best.length || subset.length < 2) continue;
    if (hasPaper && !subset.some((m) => m.id === "paper")) continue;
    if (isPlausible(subset)) best = subset;
  }
  if (best.length) {
    best.dropped = milestones.filter((m) => !best.includes(m));
  }
  return best;
};

// Pages put a date's label on one side: "Paper Submission: Mar 11" or
// "Sep 16, 2026 (23:59 PST): Paper submission". The colons decide; with
// only a stray colon or two both readings are tried and the one with more
// dates in cycle order wins.
export const discoverMilestones = (pageText, cfpUrl) => {
  const hits = findDatedLabels(pageText);
  const after = hits.filter((hit) => hit.colonAfter).length;
  const before = hits.filter((hit) => hit.colonBefore).length;
  const orientations =
    Math.max(after, before) < 3 || after === before
      ? ["before", "after"]
      : after > before
        ? ["after"]
        : ["before"];
  const readings = orientations
    .map((orientation) => plausibleSubset(discoverOriented(pageText, cfpUrl, orientation)))
    .filter((found) => found.length);
  // Dates that had to be dropped speak against a reading.
  const score = (found) => found.length - (found.dropped?.length ?? 0);
  return readings.sort((a, b) => score(b) - score(a))[0] ?? [];
};

// A conference's dates follow one order. A set that breaks it (e.g. reviews
// before the abstract deadline) means dates were paired with the wrong
// labels, as on pages that print each date before its label.
// Reviews and rebuttal share a tier: some venues release reviews first,
// while ARR venues open the author response before meta-reviews.
// Tiers follow the milestone kind, so hand-written ids ("notification",
// "intention", ...) are checked too.
const KIND_TIER = {
  open: 0,
  abstract: 0,
  registration: 0,
  paper: 1,
  supplementary: 1,
  review: 2,
  rebuttal: 2,
  decision: 3,
  notification: 3,
  camera_ready: 4,
};
// A commitment follows the reviews although it is shown as a registration.
const tierOf = (m) => (m.id === "commitment" ? KIND_TIER.review : KIND_TIER[m.kind]);
export const isPlausible = (milestones) => {
  const byOrder = milestones
    .filter((m) => m.kind in KIND_TIER)
    .sort((a, b) => a.deadline_at.localeCompare(b.deadline_at));
  if (!byOrder.length) return false;
  for (let i = 1; i < byOrder.length; i += 1) {
    if (tierOf(byOrder[i]) < tierOf(byOrder[i - 1])) {
      return false;
    }
  }
  const days = (at) => Date.parse(at) / 86_400_000;
  const first = days(byOrder[0].deadline_at);
  const last = days(byOrder.at(-1).deadline_at);
  return last - first <= 270; // one submission cycle, not two editions
};

// Conference dates such as "July 31 - August 6, 2027" written in the form the
// calendar's span parser reads ("July 31-August 6, 2027").
const findEventDates = (pageText, year) => {
  const pattern = new RegExp(
    `(?:held|takes? place|will take place|conference|from)[^.]{0,80}?\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:[-\\u2013]|to|through)\\s*(?:(${MONTHS})\\.?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(${year})`,
    "i",
  );
  const match = pattern.exec(pageText);
  if (!match) {
    // "Conference 13 th \u2013 16 th September 2027"
    const dayFirst = new RegExp(
      `(?:held|takes? place|conference|from)[^.]{0,80}?\\b(\\d{1,2})\\s*${ORD}(?:\\s+(${MONTHS}))?\\s*(?:[-\\u2013]|to|through)\\s*(\\d{1,2})\\s*${ORD}\\s+(${MONTHS})\\.?,?\\s+(${year})`,
      "i",
    ).exec(pageText);
    if (!dayFirst) return null;
    const [, from, fromMonth, to, toMonth, y] = dayFirst;
    return `${fromMonth ?? toMonth} ${Number(from)}-${fromMonth ? `${toMonth} ` : ""}${Number(to)}, ${y}`;
  }
  const [, monthA, dayA, monthB, dayB, y] = match;
  return `${monthA} ${Number(dayA)}-${monthB ? `${monthB} ` : ""}${Number(dayB)}, ${y}`;
};

// Countries a location may end with (src/utils/countryCodes.js, which also
// gives the calendar its flags). A location is only taken from the page when
// it ends with one of these, so a stray phrase is never published, and it is
// written with the calendar's name for that country.
const countryName = (name) => {
  const key = name.toLowerCase();
  const canonical = COUNTRY_ALIASES[key] ?? key;
  if (!(canonical in COUNTRY_CODES)) return null;
  return canonical
    .split(" ")
    .map((word) => (word === "usa" ? "USA" : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
};
const COUNTRIES = [...Object.keys(COUNTRY_CODES), ...Object.keys(COUNTRY_ALIASES)]
  .map((name) => name.replace(/\b\w/g, (letter) => letter.toUpperCase()))
  .map((name) => (name === "Usa" ? "USA" : name === "Uk" ? "UK" : name === "Uae" ? "UAE" : name))
  .sort((a, b) => b.length - a.length);
// Pages sometimes write the country in capitals ("Tokyo, JAPAN").
const COUNTRY_PATTERN = COUNTRIES.flatMap((c) => [escapeRegex(c), escapeRegex(c.toUpperCase())]).join("|");

// "... will be held at The Carlu in Toronto, Canada", "... takes place June 28
// to July 2 in Tokyo, Japan" or a header such as "Rio de Janeiro, Brazil July
// 31 - August 6, 2027" -> venue and location.
const PLACE_WORD = "(?:[A-Z][\\w'.-]*|de|del|da|di|la|le|am|upon|on)";
const PLACE = `(?:${PLACE_WORD}\\s){0,3}[A-Z][\\w'.-]*(?:,\\s*(?:${PLACE_WORD}\\s){0,2}[A-Z][\\w'.-]*)?,\\s*(?:${COUNTRY_PATTERN})`;
// "will be held at Barceló Maya Riviera from November 2" or "will be held
// from September 27th to October 1st, 2027 at the New Zealand International
// Convention Centre in Auckland": the venue alone.
const findVenueName = (pageText) => {
  const match =
    /\b(?:held|take[s]? place|hosted)\b[^.]{0,80}?\bat\s+(?:the\s+)?([A-Z][^.,;()]{2,60}?)\s+(?:from|on|in|during|between)\b/.exec(
      pageText,
    );
  return match ? match[1].trim() : null;
};

export const findEventPlace = (pageText, fullName = "") => {
  const venue = findVenueName(pageText);
  const sentence = new RegExp(
    `(?:held|take[s]? place|hosted|located)\\s+(?:[^.;]{0,80}?\\s)?in\\s+(${PLACE})\\b`,
  ).exec(pageText);
  const header = sentence
    ? null
    : new RegExp(`\\b(${PLACE})\\s+(?:${MONTHS})\\.?\\s+\\d{1,2}`).exec(pageText);
  // The page title often ends with it: "MICCAI 2027 | ... - Auckland, New Zealand".
  const title =
    sentence || header
      ? null
      : new RegExp(`[|\\u2013-]\\s+(${PLACE})\\b`).exec(pageText.slice(0, 300));
  // "13 th - 16 th September 2027, Bath, UK"
  const afterDates =
    sentence || header || title
      ? null
      : new RegExp(`\\b(?:${MONTHS})\\.?\\s+20\\d{2},\\s+(${PLACE})\\b`).exec(pageText);
  const raw = (sentence ?? header ?? title ?? afterDates)?.[1];
  if (!raw) return venue ? { venue } : null;

  const parts = raw.replace(/\s+/g, " ").trim().split(/\s*,\s*/);
  const country = countryName(parts.at(-1));
  // Words from the conference name that run into a header ("...Machine
  // Learning Rio de Janeiro, Brazil") are not part of the city.
  const nameWords = new Set(fullName.toLowerCase().split(/\s+/));
  const cityWords = parts[0].split(" ");
  while (cityWords.length > 1 && nameWords.has(cityWords[0].toLowerCase())) {
    cityWords.shift();
  }
  return {
    location: [cityWords.join(" "), ...parts.slice(1, -1), country].join(", "),
    ...(venue ? { venue } : {}),
  };
};

// A venue named without its city ("Barceló Maya Riviera") is looked up on
// OpenStreetMap. The result is used only when its name is the venue's name.
const fold = (text) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const geocodeVenue = async (venue) => {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({
      q: venue,
      format: "jsonv2",
      addressdetails: "1",
      "accept-language": "en",
      limit: "5",
    });
    const response = await fetch(url, {
      headers: { "user-agent": `${USER_AGENT} (https://mmai-laboratory.github.io)` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const results = await response.json();
    const hit = results.find((result) => fold(result.name ?? "") === fold(venue));
    const address = hit?.address;
    const city = address?.city ?? address?.municipality ?? address?.town ?? address?.village;
    if (!city || !address.country) return null;
    const code = address.country_code?.toUpperCase();
    const known = Object.keys(COUNTRY_CODES).find((name) => COUNTRY_CODES[name] === code);
    const country =
      code === "US"
        ? `${address.state}, USA`
        : known
          ? countryName(known)
          : address.country;
    return `${city}, ${country}`;
  } catch {
    return null;
  }
};

// Where the next edition takes place: its dates page, its home page, the
// pages it links as venue/travel/about, and finally a lookup of the venue.
const findEditionPlace = async (pages, editionRoot, fullName, editionYear) => {
  let venue = null;
  const tryText = (text, url) => {
    const place = text ? findEventPlace(text, fullName) : null;
    venue ??= place?.venue ?? null;
    return place?.location ? { ...place, venue: place.venue ?? venue, url } : null;
  };
  for (const { text, url } of pages) {
    const place = tryText(text, url);
    if (place) return place;
  }

  // Venue/travel/about pages linked from the edition's pages (their menus).
  const links = new Set();
  for (const pageUrl of new Set([...pages.map((page) => page.url), editionRoot])) {
    const html = await fetchHtml(pageUrl);
    for (const match of html?.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi) ?? []) {
      const label = `${match[1]} ${match[2].replace(/<[^>]+>/g, " ")}`;
      if (!/venue|location|travel|visit|accommodation|attend|about|getting|local|city/i.test(label)) continue;
      try {
        const link = new URL(match[1], pageUrl);
        if (link.host === new URL(pageUrl).host && link.href.includes(editionYear)) links.add(link.href);
      } catch {
        // not a usable link
      }
    }
  }
  for (const link of [...links].slice(0, 8)) {
    const place = tryText(await fetchPageText(link), link);
    if (place) return place;
  }

  const location = venue ? await geocodeVenue(venue) : null;
  return location ? { location, venue, url: editionRoot, geocoded: true } : venue ? { venue } : null;
};

const pageLinks = async (pageUrl) => {
  const html = await fetchHtml(pageUrl);
  return [...(html?.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi) ?? [])].flatMap(
    (match) => {
      try {
        return [{ url: new URL(match[1], pageUrl).href, label: match[2].replace(/<[^>]+>/g, " ") }];
      } catch {
        return [];
      }
    },
  );
};

// A venue may change its address scheme (bmvc2026.org -> bmvc2027.bmva.org).
// Its known pages, such as the association's page about the series, then link
// to the new site: a link whose address holds both the venue and next year.
const findLinkedEdition = async (venue, year) => {
  const key = venue.id.toLowerCase();
  const names = new RegExp(`${escapeRegex(key)}[^a-z]{0,3}${year}|${year}[^a-z]{0,3}${escapeRegex(key)}`, "i");
  for (const pageUrl of new Set([venue.event?.source_url, venue.official_url, venue.cfp_url])) {
    if (!pageUrl) continue;
    const link = (await pageLinks(pageUrl)).find(({ url }) => names.test(url));
    if (!link) continue;
    const text = await fetchPageText(link.url);
    if (text?.includes(String(year))) return { url: link.url, text, foundOn: pageUrl };
  }
  return null;
};

// A home page usually leaves its schedule to a page of its own ("/dates/").
const findDatesPage = async (homeUrl) => {
  const link = (await pageLinks(homeUrl)).find(
    ({ url, label }) =>
      new URL(url).host === new URL(homeUrl).host &&
      url !== homeUrl &&
      /\b(?:important )?dates\b|deadlines/i.test(`${label} ${new URL(url).pathname}`),
  );
  const text = link ? await fetchPageText(link.url) : null;
  return text ? { url: link.url, text } : null;
};

// Last day of an event written as the calendar reads it, or null.
const eventEnd = (dates) => {
  const match = /([A-Za-z]+)\s+\d{1,2}\s*[-\u2013]\s*(?:([A-Za-z]+)\s+)?(\d{1,2}),\s*(\d{4})/.exec(dates ?? "");
  if (!match) return null;
  return toDeadlineAt(`${match[2] ?? match[1]} ${match[3]}, ${match[4]}`, "AoE")?.slice(0, 10) ?? null;
};

// ── Per-venue decisions ───────────────────────────────────────────────────

const lastDate = (venue) =>
  (venue.milestones ?? [])
    .map((m) => m.deadline_at)
    .filter((at) => at && !at.startsWith(PLACEHOLDER))
    .sort()
    .at(-1);

const pageMilestones = (venue) =>
  (venue.milestones ?? []).filter((m) => !m.source_parser?.url);

// Conferences reviewed by ARR name their dates after it.
const isArrVenue = (venue) => (venue.milestones ?? []).some((m) => m.id === "arr-submission");
const forVenue = (venue, found) => {
  if (!isArrVenue(venue)) return found;
  const names = {
    paper: { id: "arr-submission", label: "ARR submission deadline", short_label: "ARR submission" },
    reviews: { label: "ARR meta-reviews released", short_label: "Meta-review" },
    commitment: { label: `${venue.name} commitment deadline` },
  };
  const named = found.map((m) => ({ ...m, ...names[m.id] }));
  if (found.dropped) named.dropped = found.dropped;
  return named;
};

const replacePageMilestones = (venue, discovered, rollover = false) => {
  // Dates read from another page (ARR dates for the *ACL venues) stay. On a
  // rollover they go: their rows name last year's ARR cycle, and the venue's
  // own page lists the same dates.
  const shared = rollover ? [] : (venue.milestones ?? []).filter((m) => m.source_parser?.url);
  const own = discovered.filter((d) => !shared.some((m) => m.id === d.id));
  return [...own.map(({ _found, ...m }) => m), ...shared];
};

const summarize = (milestones) =>
  milestones
    .map((m) => `${m.short_label} ${m.deadline_at.slice(0, 10)} ("${m._found}")`)
    .join(", ");

const run = async () => {
  const data = JSON.parse(await fs.readFile(contentFile, "utf8"));
  const changes = [];
  const unresolved = [];

  for (const venue of data.venues) {
    if (only && !only.includes(venue.id)) continue;
    const name = venue.name;
    const pageText = await fetchPageText(venue.cfp_url);
    // Dates read from another page (ARR) are not checked against this one.
    const current = pageText
      ? extractMilestones(
          { ...venue, milestones: pageMilestones(venue) },
          { [venue.cfp_url]: pageText },
        )
      : { extracted: {}, errors: ["page unavailable"] };
    const parsersWork =
      pageMilestones(venue).some((m) => m.source_parser) &&
      current.errors.length === 0;
    const cycleOver = !lastDate(venue) || lastDate(venue).slice(0, 10) < today;
    // The edition year comes from the URL ("/2026/") or, for a page that
    // keeps one address for every edition (wacv.thecvf.com), from the event.
    const yearInUrl = Number((venue.cfp_url.match(/20\d{2}/) ?? [])[0]);
    const urlYear =
      yearInUrl || Number((String(venue.event?.dates ?? "").match(/20\d{2}/) ?? [])[0]);
    // A reading that disagrees with dates the working parsers confirm has
    // paired labels with the wrong dates, so none of it is trusted.
    const agrees = (found) =>
      found.every(
        (m) =>
          !(m.id in current.extracted) ||
          current.extracted[m.id].slice(0, 10) === m.deadline_at.slice(0, 10),
      );
    let nextPageSeen = "";
    let seriesPage = "";

    // A. The current edition is over: look for the next one.
    if (cycleOver && urlYear) {
      let nextUrl = yearInUrl
        ? venue.cfp_url.replaceAll(String(urlYear), String(urlYear + 1))
        : venue.cfp_url;
      let nextText = nextUrl === venue.cfp_url && pageText ? pageText : await fetchPageText(nextUrl);
      if (yearInUrl && !nextText?.includes(String(urlYear + 1))) {
        const linked = await findLinkedEdition(venue, urlYear + 1);
        if (linked) {
          ({ url: nextUrl, text: nextText } = linked);
          if (!linked.foundOn.includes(String(urlYear))) seriesPage = linked.foundOn;
        }
      }
      if (nextText && nextText.includes(String(urlYear + 1))) {
        if (nextUrl !== venue.cfp_url) nextPageSeen = nextUrl;
        let found = discoverMilestones(nextText, nextUrl);
        if (!found.some((m) => m.id === "paper") && yearInUrl) {
          const dates = await findDatesPage(nextUrl);
          if (dates) {
            ({ url: nextUrl, text: nextText } = dates);
            found = discoverMilestones(nextText, nextUrl);
          }
        }
        const paper = found.find((m) => m.id === "paper");
        const hasSchedule =
          Boolean(paper) && paper.deadline_at.slice(0, 10) >= today && isPlausible(found);
        let eventDates = findEventDates(nextText, urlYear + 1);
        // Deadlines still "TBC": once the current event is over, the next
        // edition is shown without them, and they are read when they appear.
        const eventOver = (eventEnd(venue.event?.dates) ?? "9999") < today;
        if (hasSchedule || (!paper && eventOver && yearInUrl)) {
          // The location is often on the edition's home page rather than on
          // its dates page. Last year's location is never kept: without a
          // location stated on the new pages it becomes "Location TBA".
          const yearIndex = nextUrl.indexOf(String(urlYear + 1));
          const slash = yearIndex >= 0 ? nextUrl.indexOf("/", yearIndex) : -1;
          const editionRoot =
            yearIndex < 0
              ? `${new URL(nextUrl).origin}/`
              : slash > 0
                ? nextUrl.slice(0, slash + 1)
                : nextUrl;
          const rootText =
            editionRoot !== nextUrl ? await fetchPageText(editionRoot) : null;
          if (rootText && !eventDates) eventDates = findEventDates(rootText, urlYear + 1);
          if (!hasSchedule && !eventDates) {
            unresolved.push(`- **${name}**: 다음 연도 페이지는 열렸지만 아직 일정과 개최 기간이 없습니다 — ${nextUrl}`);
            continue;
          }
          if (!hasSchedule) found = [];
          const place = await findEditionPlace(
            [
              { text: nextText, url: nextUrl },
              { text: rootText, url: editionRoot },
            ],
            editionRoot,
            venue.full_name,
            String(urlYear + 1),
          );
          if (venue.event) {
            venue.event.location = place?.location ?? "Location TBA";
            venue.event.venue = place?.venue ?? "Venue TBA";
            venue.event.source_url = place?.url ?? editionRoot;
            // Never keep last year's dates: the card's year comes from them.
            venue.event.dates = eventDates ?? `Dates TBA, ${urlYear + 1}`;
          }
          venue.cfp_url = nextUrl;
          // The page that linked this edition is kept to find the one after it.
          if (seriesPage) venue.official_url = seriesPage;
          else if (venue.official_url.includes(String(urlYear))) venue.official_url = editionRoot;
          // "WACV 2027" -> "WACV 2028"
          venue.name = venue.name.replaceAll(String(urlYear), String(urlYear + 1));
          if (venue.full_name) {
            venue.full_name = venue.full_name.replaceAll(String(urlYear), String(urlYear + 1));
          }
          venue.status = hasSchedule ? "verified" : "awaiting_cfp";
          venue.source_checked_at = new Date().toISOString();
          venue.source_evidence = String(urlYear + 1);
          found = forVenue(venue, found);
          venue.milestones = replacePageMilestones(venue, found, true);
          changes.push(
            `- **${name}**: ${urlYear} → ${urlYear + 1} 페이지로 전환 (${nextUrl})\n  - 일정: ${found.length ? summarize(found) : "공식 페이지에 아직 미정 → 발표되면 자동 반영"}\n  - 개최 기간: ${eventDates ?? `찾지 못함 → Dates TBA, ${urlYear + 1}`} · 개최지: ${place?.location ? `${place.location}${place.geocoded ? ` (공식 페이지의 "${place.venue}"를 지도에서 찾음)` : ""}` : "찾지 못함 → Location TBA"}${found.dropped?.length ? `\n  - 제외: ${summarize(found.dropped)} — 다른 일정과 순서가 맞지 않음` : ""}`,
          );
          continue;
        }
      }
    }

    // B. The page is reachable but some parsers no longer match it. Only the
    // dates that failed are replaced; working ones stay as they are.
    // A finished edition is left to the rollover above.
    if (pageText && !parsersWork) {
      const found = forVenue(venue, discoverMilestones(pageText, venue.cfp_url));
      const hasDates = Boolean(lastDate(venue));
      const failing = pageMilestones(venue)
        .filter((m) => m.source_parser && !(m.id in current.extracted))
        .map((m) => m.id);
      // With no dates yet (e.g. "awaiting CFP"), everything found is used;
      // otherwise only replacements for failing dates that are still ahead.
      const replacements = hasDates
        ? found.filter((m) => {
            if (!failing.includes(m.id)) return false;
            // In a finished edition a far-off future date belongs to
            // something else (another track, the next edition).
            if (!cycleOver && m.deadline_at.slice(0, 10) >= today) return true;
            // A date that already passed is still corrected when it is the
            // same row read again (e.g. a deadline extended by a day).
            const old = pageMilestones(venue).find((x) => x.id === m.id)?.deadline_at;
            return old && !old.startsWith(PLACEHOLDER) &&
              Math.abs(Date.parse(old) - Date.parse(m.deadline_at)) <= 45 * 86_400_000;
          })
        : found;
      const merged = [
        ...replacements,
        ...(venue.milestones ?? []).filter(
          (m) => !replacements.some((r) => r.id === m.id) && !m.deadline_at.startsWith(PLACEHOLDER),
        ),
      ];
      const usable =
        agrees(found) &&
        replacements.length > 0 &&
        (hasDates || replacements.some((m) => m.id === "paper")) &&
        isPlausible(merged);
      if (usable) {
        venue.status = "verified";
        venue.source_checked_at = new Date().toISOString();
        venue.milestones = hasDates
          ? (venue.milestones ?? []).map((m) => {
              const r = replacements.find((x) => x.id === m.id);
              if (!r) return m;
              const { _found, ...rest } = r;
              // A rebuttal's label says whether it is the begin or the due date.
              const label = m.id === "rebuttal" ? rest.label : m.label;
              return { ...m, ...rest, label, short_label: m.short_label, kind: m.kind };
            })
          : replacePageMilestones(venue, found);
        changes.push(
          `- **${name}**: 바뀐 항목 이름에 맞춰 읽기 규칙 갱신\n  - 일정: ${summarize(replacements)}`,
        );
        continue;
      }
    }

    // Rows that were "TBA" (reviews, commitment, decisions, ...) or missing
    // get their dates later, some of them after the paper deadline.
    const eventAhead = (eventEnd(venue.event?.dates) ?? "") >= today;
    if (pageText && parsersWork && (!cycleOver || eventAhead)) {
      const found = forVenue(venue, discoverMilestones(pageText, venue.cfp_url));
      const added = found.filter(
        (m) =>
          m.deadline_at.slice(0, 10) >= today &&
          m.kind !== "camera_ready" &&
          !venue.milestones.some(
            (x) =>
              x.id === m.id ||
              (["open", "paper"].includes(m.kind) && x.kind === m.kind) ||
              (m.kind === "decision" && KIND_TIER[x.kind] === KIND_TIER.decision),
          ),
      );
      const known = venue.milestones.filter((m) => !m.deadline_at.startsWith(PLACEHOLDER));
      if (added.length && agrees(found) && isPlausible([...added, ...known])) {
        venue.milestones.push(...added.map(({ _found, ...m }) => m));
        venue.source_checked_at = new Date().toISOString();
        changes.push(`- **${name}**: 새로 발표된 일정 추가\n  - 일정: ${summarize(added)}`);
        continue;
      }
    }

    if (nextPageSeen) {
      unresolved.push(
        `- **${name}**: 다음 연도 페이지는 열렸지만 일정을 안전하게 읽지 못해 반영하지 않았습니다 — ${nextPageSeen}`,
      );
    } else if (!parsersWork && !cycleOver) {
      unresolved.push(
        `- **${name}**: 공식 페이지에서 일정을 읽지 못했습니다 (${current.errors.join(", ") || "parser 없음"}) — ${venue.cfp_url}`,
      );
    }
  }

  if (changes.length && !dryRun) {
    validateDeadlineContent(data);
    await fs.writeFile(contentFile, `${JSON.stringify(data, null, 4)}\n`);
  }

  const report = [
    changes.length ? "### 자동으로 갱신한 학회\n" + changes.join("\n") : "",
    unresolved.length
      ? "### 확인이 필요한 학회\n" + unresolved.join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  console.log(report || "[deadlines] nothing to update");
  if (reportFile) await fs.writeFile(reportFile, `${report}\n`);
};

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isExecutedDirectly) {
  run().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
