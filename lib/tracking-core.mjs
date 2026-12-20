const LABEL = { meta: "Meta", google: "Google Ads", ga4: "GA4" };
const FAILED_WARNING = 0.05;

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The tracking server's /status turned into what the Connections page shows: the last 7 days per
 * destination and the problems worth acting on. `today` is a UTC date, as the server counts in UTC.
 */
export function summarizeTracking(status, today) {
  const from = addDays(today, -6);
  const destinations = status.destinations.map(destination => {
    const t = { delivered: 0, blocked: 0, failed: 0, skipped: 0 };
    for (const r of status.days) {
      if (r.destination !== destination || r.day < from || r.day > today) continue;
      t.delivered += r.delivered; t.blocked += r.blocked; t.failed += r.failed; t.skipped += r.skipped;
    }
    const attempted = t.delivered + t.blocked + t.failed;
    return {
      destination, label: LABEL[destination] ?? destination, ...t,
      blockedShare: attempted ? t.blocked / attempted : null,
      failedShare: attempted ? t.failed / attempted : null,
    };
  });
  const lastDay = status.days.reduce((max, r) => (r.day > max ? r.day : max), "") || null;

  const warnings = [];
  if (status.mode === "mock") warnings.push("Mock mode: nothing is sent to the platforms.");
  if (status.mode === "test") warnings.push("Test mode: the platforms check events but do not count them.");
  if (status.deadLetters > 0) warnings.push(`${status.deadLetters} deliveries failed and are waiting. Fix the cause, then send them again.`);
  for (const d of destinations) {
    if (d.failedShare !== null && d.failedShare >= FAILED_WARNING) warnings.push(`${d.label} rejected ${Math.round(d.failedShare * 100)}% of events in the last 7 days.`);
  }
  if (!lastDay) warnings.push("No events yet.");
  else if (lastDay < addDays(today, -1)) warnings.push(`No events since ${lastDay}. Check the site tag and the shop webhooks.`);
  return { mode: status.mode, inputs: status.inputs, deadLetters: status.deadLetters, destinations, lastDay, warnings };
}
