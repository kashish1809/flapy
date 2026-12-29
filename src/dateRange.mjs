// Date-range parsing and validation helpers for generate.mjs.
// Extracted so tests can import them without triggering main().

/**
 * Parse a YYYY-MM-DD string into a Date (UTC midnight).
 * Returns null if the format is wrong or the date doesn't exist.
 */
export function parseDate(str) {
  if (typeof str !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (!m) return null;
  const [, ys, ms, ds] = m;
  const y = Number(ys);
  const mo = Number(ms);
  const d = Number(ds);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // Construct in UTC and verify the components round-trip.
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    return null; // e.g. Feb 30
  }
  return date;
}

/** Format a UTC Date as YYYY-MM-DD. */
function fmtDate(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Return start-of-day and end-of-day ISO strings for a UTC Date.
 */
export function toISORangeStrings(from, to) {
  const pad = (n) => String(n).padStart(2, "0");
  const fmtStart = (d) =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T00:00:00Z`;
  const fmtEnd = (d) =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T23:59:59Z`;
  return { from: fmtStart(from), to: fmtEnd(to) };
}

/**
 * Validate and resolve date-range CLI options.
 *
 * Inputs (all optional):
 *   year   – string like "2025"
 *   from   – string like "2025-03-01"
 *   to     – string like "2025-08-31"
 *   weeks  – string like "26"
 *
 * Returns { from: Date|null, to: Date|null, weeks: number|null }.
 * Throws with a clear message on invalid input.
 */
export function resolveRange({ year, from, to, weeks } = {}) {
  const now = new Date();
  // Today in UTC at end-of-day
  const todayUTC = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );

  // --- mutual exclusion ---
  const groups = [];
  if (year != null) groups.push("--year");
  if (from != null || to != null) groups.push("--from/--to");
  if (weeks != null) groups.push("--weeks");

  if (groups.length > 1) {
    throw new Error(
      `${groups.join(" and ")} are mutually exclusive. Use only one at a time.`
    );
  }

  // --- --weeks ---
  if (weeks != null) {
    const n = Number(weeks);
    if (!Number.isInteger(n) || n < 1 || n > 53) {
      throw new Error(
        `--weeks must be an integer between 1 and 53, got "${weeks}". Example: --weeks 26`
      );
    }
    return { from: null, to: null, weeks: n };
  }

  // --- --year ---
  if (year != null) {
    const y = Number(year);
    if (!Number.isInteger(y) || !/^\d{4}$/.test(year)) {
      throw new Error(
        `--year must be a four-digit year, got "${year}". Example: --year 2025`
      );
    }
    if (y < 2005) {
      throw new Error(
        `--year must be 2005 or later (GitHub launched in 2008, contributions go back to ~2005). Got ${y}.`
      );
    }
    if (y > todayUTC.getUTCFullYear()) {
      throw new Error(
        `--year cannot be in the future. Current year is ${todayUTC.getUTCFullYear()}, got ${y}.`
      );
    }
    const fromDate = new Date(Date.UTC(y, 0, 1));
    const toDate = new Date(Date.UTC(y, 11, 31));
    return { from: fromDate, to: toDate, weeks: null };
  }

  // --- --from / --to ---
  if (from != null || to != null) {
    let fromDate = from != null ? parseDate(from) : null;
    let toDate = to != null ? parseDate(to) : null;

    if (from != null && !fromDate) {
      throw new Error(
        `Invalid --from date "${from}". Use YYYY-MM-DD format with a real calendar date. Example: --from 2025-03-01`
      );
    }
    if (to != null && !toDate) {
      throw new Error(
        `Invalid --to date "${to}". Use YYYY-MM-DD format with a real calendar date. Example: --to 2025-08-31`
      );
    }

    // Fill in the missing end.
    if (fromDate && !toDate) {
      // to = from + 1 year, capped at today
      toDate = new Date(
        Date.UTC(fromDate.getUTCFullYear() + 1, fromDate.getUTCMonth(), fromDate.getUTCDate())
      );
      if (toDate > todayUTC) toDate = todayUTC;
    }
    if (!fromDate && toDate) {
      fromDate = new Date(
        Date.UTC(toDate.getUTCFullYear() - 1, toDate.getUTCMonth(), toDate.getUTCDate())
      );
    }

    // from <= to
    if (fromDate > toDate) {
      throw new Error(
        `--from (${fmtDate(fromDate)}) is after --to (${fmtDate(toDate)}). The start date must be on or before the end date.`
      );
    }

    // At most 1 year (GitHub API limit). Use 366 days to accommodate leap years.
    const oneYearMs = 366 * 24 * 60 * 60 * 1000;
    if (toDate - fromDate > oneYearMs) {
      throw new Error(
        `The date range is longer than 1 year. GitHub's API allows at most 1 year between --from and --to. ` +
          `Example: --from 2025-01-01 --to 2025-12-31`
      );
    }

    return { from: fromDate, to: toDate, weeks: null };
  }

  // No range specified → default behavior.
  return { from: null, to: null, weeks: null };
}

/**
 * Trim a columns array to keep only the last N weekly columns.
 */
export function trimWeeks(columns, n) {
  if (n == null || n >= columns.length) return columns;
  return columns.slice(columns.length - n);
}
