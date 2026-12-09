import DEADLINE_DATA from "../generated/deadlines.generated.json";

const FALLBACK_AREA_LABEL = "Other";

export const DEADLINE_AREAS = (DEADLINE_DATA.meta?.area_order ?? []).map(
  (key) => ({
    key,
    label: DEADLINE_DATA.meta?.area_labels?.[key] ?? FALLBACK_AREA_LABEL,
  }),
);

// Timezone used for the prerendered page and the first client render, so the
// build and the browser produce the same markup. After hydration the page
// switches to the viewer's own timezone (see getViewerTimeZone).
export const DEADLINE_DISPLAY_TIMEZONE =
  DEADLINE_DATA.meta?.display_timezone ?? "Asia/Seoul";

const isValidTimeZone = (timeZone) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

// The viewer's IANA timezone as the browser reports it (it follows the
// device's location settings), or the default when it cannot be read.
export const getViewerTimeZone = () => {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return timeZone && isValidTimeZone(timeZone)
      ? timeZone
      : DEADLINE_DISPLAY_TIMEZONE;
  } catch {
    return DEADLINE_DISPLAY_TIMEZONE;
  }
};

// en-US has no abbreviation for these zones and would print "GMT+9".
const ZONE_ABBREVIATIONS = {
  "Asia/Seoul": "KST",
  "Asia/Tokyo": "JST",
};

// Short zone name for labels, e.g. "KST", "PDT" or "GMT+5:30" when the
// locale has no abbreviation for it.
export const getTimeZoneShortName = (
  timeZone = DEADLINE_DISPLAY_TIMEZONE,
  date = new Date(),
) => {
  if (ZONE_ABBREVIATIONS[timeZone]) {
    return ZONE_ABBREVIATIONS[timeZone];
  }
  try {
    const part = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    })
      .formatToParts(date)
      .find((item) => item.type === "timeZoneName");
    return part?.value ?? timeZone;
  } catch {
    return timeZone;
  }
};

// "Asia/Seoul" -> "Seoul", "America/Los_Angeles" -> "Los Angeles".
export const getTimeZoneCityName = (timeZone = DEADLINE_DISPLAY_TIMEZONE) =>
  String(timeZone).split("/").pop().replace(/_/g, " ");

export const DEADLINE_STATUS_META = {
  verified: { label: "Official CFP verified", tone: "verified" },
  awaiting_cfp: { label: "Awaiting current CFP", tone: "awaiting" },
  needs_review: { label: "Source needs review", tone: "review" },
  estimated: { label: "Estimated", tone: "estimated" },
};

const asDate = (value) => {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : new Date(timestamp);
};

export const getVenueStatusMeta = (status) =>
  DEADLINE_STATUS_META[status] ?? {
    label: "Source status unavailable",
    tone: "awaiting",
  };

const YEAR_PATTERN = /\b(?:19|20)\d{2}\b/g;

// Venue names in the dataset are inconsistent: some carry the edition year
// ("ICLR 2027"), most do not ("AAAI"). Derive the missing year from the event
// dates so every card reads "<name> <year>", and leave names that already
// state a year untouched — those are authored deliberately.
export const getVenueDisplayName = (venue) => {
  const name = String(venue?.name ?? "").trim();
  if (!name || YEAR_PATTERN.test(name)) {
    YEAR_PATTERN.lastIndex = 0;
    return name;
  }
  YEAR_PATTERN.lastIndex = 0;

  const years = String(venue?.event?.dates ?? "").match(YEAR_PATTERN);
  YEAR_PATTERN.lastIndex = 0;
  return years?.length ? `${name} ${years[years.length - 1]}` : name;
};

export const getAllVenues = () =>
  [...(DEADLINE_DATA.venues ?? [])]
    .map((venue) => ({
      ...venue,
      name: getVenueDisplayName(venue),
      milestones: [...(venue.milestones ?? [])].sort(
        (left, right) =>
          Date.parse(left.deadline_at) - Date.parse(right.deadline_at),
      ),
    }))
    .sort((left, right) => {
      const leftHasMilestones = left.milestones.length > 0;
      const rightHasMilestones = right.milestones.length > 0;
      if (leftHasMilestones !== rightHasMilestones) {
        return leftHasMilestones ? -1 : 1;
      }
      return left.name.localeCompare(right.name);
    });

export const getDefaultMilestoneId = (venue, now = new Date()) => {
  const nextMilestone = venue.milestones?.find((milestone) => {
    const deadline = asDate(milestone.deadline_at);
    return deadline && deadline > now;
  });

  return nextMilestone?.id ?? venue.milestones?.[0]?.id ?? null;
};

// Deadline in the given timezone with its zone name, e.g.
// "Nov 14, 2026, 9:00 PM KST" or "Nov 14, 2026, 4:00 AM PST".
export const formatDeadlineInDisplayTimezone = (
  deadlineAt,
  timeZone = DEADLINE_DISPLAY_TIMEZONE,
) => {
  const date = asDate(deadlineAt);
  if (!date) {
    return "Date unavailable";
  }

  const formatted = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
  return `${formatted} ${getTimeZoneShortName(timeZone, date)}`;
};

export const formatSourceCheckedAt = (
  checkedAt,
  timeZone = DEADLINE_DISPLAY_TIMEZONE,
) => {
  const date = asDate(checkedAt);
  if (!date) {
    return "Not checked yet";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  }).format(date);
};

export const getCountdownLabel = (deadlineAt, now) => {
  const deadline = asDate(deadlineAt);
  if (!deadline || !now) {
    return "Calculating…";
  }

  const remainingMs = deadline.getTime() - now.getTime();
  if (remainingMs <= 0) {
    return "Closed";
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  return `${days}d ${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
};

// ── Calendar helpers ────────────────────────────────────────────────────────
// Deadlines carry their own offsets (often AoE), so bucket them by the calendar
// day they land on in the display timezone: an AoE deadline can fall on the
// next day in Seoul and on the same day in California.
const dayKeyFormatters = new Map();
const getDayKeyFormatter = (timeZone) => {
  if (!dayKeyFormatters.has(timeZone)) {
    dayKeyFormatters.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
    );
  }
  return dayKeyFormatters.get(timeZone);
};

export const toDisplayDayKey = (value, timeZone = DEADLINE_DISPLAY_TIMEZONE) => {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return getDayKeyFormatter(timeZone).format(parsed);
};

export const getDeadlineCalendarEntries = (
  venues = getAllVenues(),
  timeZone = DEADLINE_DISPLAY_TIMEZONE,
) => {
  const byDay = new Map();

  venues.forEach((venue) => {
    (venue.milestones ?? []).forEach((milestone) => {
      const dayKey = toDisplayDayKey(milestone.deadline_at, timeZone);
      if (!dayKey) {
        return;
      }
      if (!byDay.has(dayKey)) {
        byDay.set(dayKey, []);
      }
      const [firstSite] = getLocationSegments(venue.event?.location);
      byDay.get(dayKey).push({
        id: `${venue.id}-${milestone.id}`,
        venueId: venue.id,
        venueName: venue.name,
        venueFullName: venue.full_name ?? "",
        label: milestone.short_label || milestone.label,
        fullLabel: milestone.label || milestone.short_label,
        kind: milestone.kind,
        deadlineAt: milestone.deadline_at,
        timezoneLabel: milestone.timezone_label ?? "",
        cfpUrl: venue.cfp_url ?? "",
        code: firstSite?.code ?? null,
        country: firstSite?.country ?? null,
      });
    });
  });

  byDay.forEach((entries) =>
    entries.sort((a, b) => a.deadlineAt.localeCompare(b.deadlineAt)),
  );

  return byDay;
};

const monthNumberFromName = (name) => {
  const parsed = Date.parse(`${name} 1, 2000`);
  return Number.isNaN(parsed) ? null : new Date(parsed).getMonth();
};

const pad2 = (value) => String(value).padStart(2, "0");

// Conference run dates ("September 27-October 1, 2026") shown as a spanning bar
// on the calendar, distinct from the point-in-time submission milestones. Names
// with only a month ("August 2027") yield no span.
export const getConferenceSpans = (venues = getAllVenues()) => {
  const spans = venues
    .map((venue) => {
      const dates = venue.event?.dates ?? "";
      const match = dates.match(
        /([A-Za-z]+)\s+(\d{1,2})\s*[-\u2013]\s*(?:([A-Za-z]+)\s+)?(\d{1,2}),\s*(\d{4})/,
      );
      if (!match) {
        return null;
      }
      const [, monthA, day1, monthB, day2, year] = match;
      const startMonth = monthNumberFromName(monthA);
      const endMonth = monthNumberFromName(monthB || monthA);
      if (startMonth === null || endMonth === null) {
        return null;
      }
      const [firstSite] = getLocationSegments(venue.event?.location);
      return {
        venueId: venue.id,
        name: venue.name,
        fullName: venue.full_name ?? "",
        code: firstSite?.code ?? null,
        country: firstSite?.country ?? null,
        dates: venue.event?.dates ?? "",
        location: venue.event?.location ?? "",
        officialUrl: venue.event?.source_url ?? venue.official_url ?? venue.cfp_url ?? "",
        start: `${year}-${pad2(startMonth + 1)}-${pad2(Number(day1))}`,
        end: `${year}-${pad2(endMonth + 1)}-${pad2(Number(day2))}`,
      };
    })
    .filter(Boolean);
  spans.sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end),
  );
  // Stable vertical lane per run so overlapping conferences keep the same row
  // across days (a lane is reused once its previous run has ended); this keeps
  // each band continuous instead of jumping rows when a neighbour ends.
  const laneEnds = [];
  spans.forEach((span) => {
    let lane = laneEnds.findIndex((end) => end < span.start);
    if (lane === -1) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = span.end;
    span.lane = lane;
  });
  return spans;
};

// Sunday-start grid sized to the weeks the month actually spans, so a month
// that fits in five rows does not render a trailing week of next month.
export const buildMonthGrid = (year, monthIndex) => {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex, 1));
  const leadingBlanks = firstOfMonth.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cellCount = Math.ceil((leadingBlanks + daysInMonth) / 7) * 7;

  const start = new Date(firstOfMonth);
  start.setUTCDate(1 - leadingBlanks);

  return Array.from({ length: cellCount }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    const pad = (value) => String(value).padStart(2, "0");

    return {
      key: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
      day: date.getUTCDate(),
      inMonth: date.getUTCMonth() === monthIndex,
    };
  });
};

/* Country names as they appear at the end of a venue location string, mapped
   to ISO 3166-1 alpha-2 codes. Locations are authored in content, so this is
   a small closed set rather than a general geocoder. */
const COUNTRY_CODES = {
  australia: "AU",
  brazil: "BR",
  canada: "CA",
  china: "CN",
  france: "FR",
  cyprus: "CY",
  greece: "GR",
  "hong kong": "HK",
  hungary: "HU",
  italy: "IT",
  japan: "JP",
  morocco: "MA",
  netherlands: "NL",
  "new zealand": "NZ",
  vietnam: "VN",
  "south korea": "KR",
  sweden: "SE",
  "united kingdom": "GB",
  usa: "US",
};

const toFlagEmoji = (countryCode) =>
  String.fromCodePoint(
    ...[...countryCode].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65),
  );

/* Splits a location into its display segments, each carrying the flag for the
   country it ends with. Multi-site events separate sites with ";", so each
   site keeps its own flag. Segments whose country is unknown render as plain
   text rather than guessing. */
export const getLocationSegments = (location) => {
  if (!location) {
    return [];
  }

  return location
    .split(";")
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((segment) => {
      const country = segment.split(",").pop().trim().toLowerCase();
      const code = COUNTRY_CODES[country];

      return {
        text: segment,
        country: code ? segment.split(",").pop().trim() : null,
        // ISO alpha-2 (lowercase) for the bundled SVG flags; emoji stays as a
        // convenience but is not used for rendering (no Windows glyphs).
        code: code ? code.toLowerCase() : null,
        flag: code ? toFlagEmoji(code) : null,
      };
    });
};
