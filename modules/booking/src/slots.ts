/**
 * Slot rules evaluated by PostgreSQL, so time-zone and DST handling use the IANA database through
 * `AT TIME ZONE` (no hand-written offset arithmetic). One SQL text checks both a single requested
 * start (validation) and a generated list of candidates (availability), so the two can never
 * disagree.
 *
 * Parameters: $1 workspace_id, $2 resource_id, $3 duration minutes, $4 "now" (server clock),
 * $5 booking id to ignore (reschedule) or NULL, $6 the candidate input (an instant or a local date).
 *
 * Problems: outside_hours | too_soon | too_far | taken. A local start that does not exist (the hour
 * skipped when DST starts) is never generated; a requested instant is always a real instant.
 * The `taken` check is advisory: the exclusion constraint bookings_no_overlap is the authority.
 */
export type SlotProblem = 'outside_hours' | 'too_soon' | 'too_far' | 'taken';

const PREAMBLE = `
WITH s AS (
  SELECT time_zone AS tz, booking_slot_minutes AS step, booking_min_notice_minutes AS notice,
         booking_horizon_days AS horizon
    FROM app.operations_settings WHERE workspace_id = $1
),
hrs AS (
  SELECT h.iso_weekday, h.opens_minute, h.closes_minute FROM app.opening_hours h
   WHERE h.workspace_id = $1 AND h.scope = 'bookings' AND h.active
     AND (h.resource_id = $2 OR (h.resource_id IS NULL AND NOT EXISTS (
           SELECT 1 FROM app.opening_hours r
            WHERE r.workspace_id = $1 AND r.scope = 'bookings' AND r.active AND r.resource_id = $2)))
),`;

const EVALUATE = `
loc AS (
  SELECT DISTINCT c.starts_at, c.starts_at + make_interval(mins => $3::int) AS ends_at,
         c.starts_at AT TIME ZONE s.tz AS ls,
         (c.starts_at + make_interval(mins => $3::int)) AT TIME ZONE s.tz AS le,
         s.step, s.notice, s.horizon
    FROM cand c, s
),
m AS (
  SELECT loc.*,
         (extract(hour FROM ls) * 60 + extract(minute FROM ls))::int AS start_min,
         CASE WHEN le::date > ls::date AND le::time = time '00:00' THEN 1440
              ELSE (extract(hour FROM le) * 60 + extract(minute FROM le))::int END AS end_min,
         (le::date = ls::date OR (le::date = ls::date + 1 AND le::time = time '00:00')) AS same_day,
         (extract(second FROM ls) = 0) AS whole_minute
    FROM loc
)
SELECT m.starts_at, m.ends_at,
  CASE
    WHEN NOT m.whole_minute OR NOT m.same_day THEN 'outside_hours'
    WHEN NOT EXISTS (
      SELECT 1 FROM hrs
       WHERE hrs.iso_weekday = extract(isodow FROM m.ls)
         AND m.start_min >= hrs.opens_minute AND m.end_min <= hrs.closes_minute
         AND (m.start_min - hrs.opens_minute) % m.step = 0) THEN 'outside_hours'
    WHEN m.starts_at < $4::timestamptz + make_interval(mins => m.notice) THEN 'too_soon'
    WHEN m.starts_at > $4::timestamptz + make_interval(days => m.horizon) THEN 'too_far'
    WHEN EXISTS (
      SELECT 1 FROM app.bookings b
       WHERE b.workspace_id = $1 AND b.resource_id = $2 AND b.status = 'confirmed'
         AND b.id IS DISTINCT FROM $5::uuid
         AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(m.starts_at, m.ends_at, '[)')) THEN 'taken'
    ELSE NULL
  END AS problem
FROM m
ORDER BY m.starts_at`;

/** Check one requested start instant ($6 = timestamptz). */
export const CHECK_ONE_SQL = `${PREAMBLE}
cand AS (SELECT $6::timestamptz AS starts_at),
${EVALUATE}`;

/**
 * Candidate starts on one local calendar date ($6 = date, interpreted in the workspace zone).
 * The round-trip filter drops local times that do not exist on that day (DST gap).
 */
export const CANDIDATES_SQL = `${PREAMBLE}
cand AS (
  SELECT ($6::date + make_interval(mins => g)) AT TIME ZONE s.tz AS starts_at
    FROM s, hrs, generate_series(hrs.opens_minute, hrs.closes_minute - $3::int, s.step) AS g
   WHERE hrs.iso_weekday = extract(isodow FROM $6::date)
     AND (($6::date + make_interval(mins => g)) AT TIME ZONE s.tz) AT TIME ZONE s.tz = $6::date + make_interval(mins => g)
),
${EVALUATE}`;
