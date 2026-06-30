const fs = require('fs');
const path = require('path');

const LOG_FILE = path.join(__dirname, '..', 'docs', 'log.txt');

/**
 * Record a single API hit.
 *
 * The same line is (a) appended to src/docs/log.txt and (b) printed to the
 * console. The file write works locally / on a normal server; on read-only
 * serverless filesystems (e.g. Vercel) it fails silently, but the console
 * line still shows up in Vercel's Runtime Logs — so logging works everywhere.
 *
 * `time` is an ISO 8601 UTC timestamp captured the moment the request is
 * logged. Set the LOG_TZ env var (e.g. "America/Toronto") to also include a
 * human-readable local time in `localTime`.
 *
 * @param {object} entry
 * @param {string} entry.event   - Short event name, e.g. "lead.received".
 * @param {string} [entry.tenant] - Resolved tenant key.
 * @param {string} [entry.ip]     - Caller IP.
 * @param {object} [entry.details] - Any extra structured details.
 */
function logHit(entry = {}) {
  const { event = 'unknown', tenant = '-', ip = '-', details = {} } = entry;

  const now = new Date();
  const record = {
    time: now.toISOString(),
    event,
    tenant,
    ip,
    ...details,
  };

  if (process.env.LOG_TZ) {
    record.localTime = now.toLocaleString('en-CA', { timeZone: process.env.LOG_TZ });
  }

  const line = JSON.stringify(record);

  // Always log to console so it's visible in Vercel's Runtime Logs.
  console.log('[LOG]', line);

  // Best-effort append to the file (no-op on read-only filesystems).
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch (err) {
    console.error('[Logger] Failed to write log:', err.message);
  }
}

module.exports = { logHit, LOG_FILE };
