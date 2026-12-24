/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from "react";
import {
  DEADLINE_AREAS,
  DEADLINE_DISPLAY_TIMEZONE,
  formatDeadlineInDisplayTimezone,
  getTimeZoneCityName,
  getTimeZoneShortName,
  getViewerTimeZone,
  formatSourceCheckedAt,
  getAllVenues,
  getCountdownLabel,
  getDefaultMilestoneId,
  getLocationSegments,
  getVenueStatusMeta,
} from "../../utils/deadlineData";
import { getFlagSvg } from "../../assets/flags/flag_index";
import DeadlineCalendar from "./Deadlines.Calendar";
import "./Deadlines.css";

const ALL_AREAS = "all";

const getSelectedMilestone = (venue, selectedMilestones, now) => {
  const selectedId =
    selectedMilestones[venue.id] ?? getDefaultMilestoneId(venue, now);
  return (
    venue.milestones.find((milestone) => milestone.id === selectedId) ?? null
  );
};

/* Owns its own per-second clock so only the countdown text re-renders. Keeping
   the ticking clock out of the parent avoids re-rendering the calendar and
   venue cards every second, which was resetting their reveal animations. */
function DeadlineCountdown({ deadlineAt }) {
  const [now, setNow] = useState(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const intervalId = window.setInterval(tick, 1_000);
    return () => window.clearInterval(intervalId);
  }, []);

  return (
    <p
      className="deadlines__countdown"
      aria-label={`Time remaining: ${getCountdownLabel(deadlineAt, now)}`}
    >
      {getCountdownLabel(deadlineAt, now)}
    </p>
  );
}

function DeadlineCard({
  venue,
  selectedMilestones,
  onSelectMilestone,
  now,
  timeZone,
}) {
  const selectedMilestone = getSelectedMilestone(
    venue,
    selectedMilestones,
    now,
  );
  const statusMeta = getVenueStatusMeta(venue.status);
  const sourceCheck = venue.source_check;
  const event = venue.event;

  return (
    <article
      id={`venue-${venue.id}`}
      data-reveal
      className="deadlines__venue page-panel page-panel--compact"
    >
      <div className="deadlines__venue-info">
        <div className="deadlines__venue-identity">
          <h2>{venue.name}</h2>
          <div className="deadlines__badges">
            {venue.areas.map((area) => {
              const areaMeta = DEADLINE_AREAS.find((item) => item.key === area);
              return (
                <span
                  key={area}
                  className="deadlines__badge deadlines__badge--area"
                >
                  {areaMeta?.label ?? area}
                </span>
              );
            })}
            <span
              className={`deadlines__badge deadlines__badge--${statusMeta.tone}`}
            >
              {statusMeta.label}
            </span>
          </div>
          <p>{venue.full_name}</p>
        </div>

        {event ? (
          <dl
            className="deadlines__event"
            aria-label={`${venue.name} event details`}
          >
            <div className="deadlines__event-item">
              <dt>Dates</dt>
              <dd>{event.dates}</dd>
            </div>
            <div className="deadlines__event-item">
              <dt>Location</dt>
              <dd className="deadlines__location">
                {getLocationSegments(event.location).map(
                  (segment, index, segments) => (
                    <span
                      key={segment.text}
                      className="deadlines__location-site"
                    >
                      {getFlagSvg(segment.code) ? (
                        <img
                          className="deadlines__flag"
                          src={getFlagSvg(segment.code)}
                          alt={segment.country}
                        />
                      ) : null}
                      {index < segments.length - 1
                        ? `${segment.text};`
                        : segment.text}
                    </span>
                  ),
                )}
              </dd>
            </div>
            <div className="deadlines__event-item">
              <dt>Venue</dt>
              <dd>{event.venue}</dd>
            </div>
          </dl>
        ) : null}
      </div>

      <div className="deadlines__venue-schedule">
        {venue.milestones.length > 0 && selectedMilestone ? (
          <div className="deadlines__schedule">
            <div
              className="deadlines__milestone-tabs"
              role="group"
              aria-label={`${venue.name} deadline stages`}
            >
              {venue.milestones.map((milestone) => {
                const isSelected = milestone.id === selectedMilestone.id;
                return (
                  <button
                    key={milestone.id}
                    type="button"
                    className={`deadlines__milestone-btn btn btn--secondary btn--sm interactive-button ${isSelected ? "is-active" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectMilestone(venue.id, milestone.id)}
                  >
                    {milestone.short_label}
                  </button>
                );
              })}
            </div>
            <div className="deadlines__milestone-detail" aria-live="polite">
              <div>
                <p className="deadlines__milestone-label">
                  {selectedMilestone.label}
                </p>
                <p className="deadlines__date">
                  {formatDeadlineInDisplayTimezone(
                    selectedMilestone.deadline_at,
                    timeZone,
                  )}
                </p>
                <p className="deadlines__timezone-note">
                  Official deadline timezone: {selectedMilestone.timezone_label}
                </p>
              </div>
              <DeadlineCountdown deadlineAt={selectedMilestone.deadline_at} />
            </div>
          </div>
        ) : (
          <div className="deadlines__empty-schedule">
            <p>
              Track-specific deadlines have not been published in the current
              official CFP.
            </p>
          </div>
        )}

        <div className="deadlines__source-meta">
          <span>
            {venue.source_checked_at
              ? `Verified ${formatSourceCheckedAt(venue.source_checked_at, timeZone)}`
              : "Official CFP will be monitored when the current cycle opens."}
          </span>
          {sourceCheck && sourceCheck.state !== "matched" ? (
            <span>{sourceCheck.message}</span>
          ) : null}
          <span className="deadlines__links">
            <a
              className="deadlines__event-link"
              href={venue.cfp_url}
              target="_blank"
              rel="noreferrer"
            >
              Official CFP <span aria-hidden="true">↗</span>
            </a>
            {event ? (
              <a
                className="deadlines__event-link"
                href={event.source_url}
                target="_blank"
                rel="noreferrer"
              >
                Event info <span aria-hidden="true">↗</span>
              </a>
            ) : null}
          </span>
        </div>
      </div>
    </article>
  );
}

function Deadlines() {
  const [selectedArea] = useState(ALL_AREAS);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMilestones, setSelectedMilestones] = useState({});
  // Resolved once on the client (null during prerender) purely to pick each
  // venue's default milestone and highlight today. The live countdown has its
  // own clock, so this never needs to tick — keeping it static prevents the
  // calendar and cards from re-rendering (and re-revealing) every second.
  const [now, setNow] = useState(null);
  // Prerender and the first client render use the default timezone so the
  // markup matches; the viewer's own timezone takes over right after.
  const [timeZone, setTimeZone] = useState(DEADLINE_DISPLAY_TIMEZONE);
  const venues = useMemo(() => getAllVenues(), []);

  useEffect(() => {
    setNow(new Date());
    setTimeZone(getViewerTimeZone());
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Time until a venue's next upcoming deadline. Venues whose deadlines have
  // all passed (or when `now` is not yet resolved, e.g. during prerender) sort
  // to the end, keeping the incoming order between them.
  const nextDeadlineValue = (venue) => {
    if (!now) {
      return Number.POSITIVE_INFINITY;
    }
    const nowMs = now.getTime();
    const upcoming = (venue.milestones ?? [])
      .map((milestone) => new Date(milestone.deadline_at).getTime())
      .filter((time) => Number.isFinite(time) && time > nowMs);
    return upcoming.length ? Math.min(...upcoming) : Number.POSITIVE_INFINITY;
  };

  const filteredVenues = useMemo(
    () =>
      venues
        .filter((venue) => {
          const matchesArea =
            selectedArea === ALL_AREAS || venue.areas.includes(selectedArea);
          const matchesQuery =
            !normalizedQuery ||
            venue.name?.toLowerCase().includes(normalizedQuery) ||
            venue.full_name?.toLowerCase().includes(normalizedQuery);
          return matchesArea && matchesQuery;
        })
        // Soonest upcoming deadline first; all-passed venues keep their order
        // at the bottom.
        .sort((a, b) => nextDeadlineValue(a) - nextDeadlineValue(b)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedArea, normalizedQuery, venues, now],
  );

  // Calendar entries no longer link to the schedule list; clicking a day now
  // opens that day's detail inside the calendar itself.
  // const handleSelectVenue = (venueId) => {
  //   if (typeof document === "undefined") return;
  //   document
  //     .getElementById(`venue-${venueId}`)
  //     ?.scrollIntoView({ behavior: "smooth", block: "start" });
  // };

  const handleSelectMilestone = (venueId, milestoneId) => {
    setSelectedMilestones((current) => ({
      ...current,
      [venueId]: milestoneId,
    }));
  };

  return (
    <div data-reveal data-reveal-load-delay="60" className="deadlines">
      <section
        data-reveal
        className="deadlines__controls page-panel page-panel--compact page-panel--section-start page-controls"
        aria-labelledby="deadlines-controls-title"
      >
        <div className="deadlines__controls-intro page-controls__intro">
          <h2 id="deadlines-controls-title">Browse venues</h2>
        </div>
        <div className="deadlines__search-wrap">
          <label
            className="deadlines__search-label page-controls__label"
            htmlFor="deadlines-search"
          >
            Search conferences
          </label>
          <input
            id="deadlines-search"
            type="search"
            className="deadlines__search-input"
            placeholder="Search by conference name (e.g. CVPR, NeurIPS)"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
      </section>

      <DeadlineCalendar venues={filteredVenues} now={now} timeZone={timeZone} />

      <section
        className="deadlines__list"
        aria-labelledby="deadlines-list-title"
      >
        <div className="deadlines__list-head">
          <div>
            <h2 id="deadlines-list-title">Conference schedule</h2>
            <p>
              {filteredVenues.length} venues · Times displayed in{" "}
              {getTimeZoneCityName(timeZone)} time (
              {getTimeZoneShortName(timeZone, now ?? undefined)})
            </p>
          </div>
        </div>
        {filteredVenues.map((venue) => (
          <DeadlineCard
            key={venue.id}
            venue={venue}
            selectedMilestones={selectedMilestones}
            onSelectMilestone={handleSelectMilestone}
            now={now}
            timeZone={timeZone}
          />
        ))}
      </section>
    </div>
  );
}

export default Deadlines;
