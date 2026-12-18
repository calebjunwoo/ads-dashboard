// Times for the scheduler container in Docker installs. Vercel uses vercel.json instead.
const DEFAULTS = { SYNC_AT: "19:17", REPORT_AT: "21:41" };
const SPEC = [["sync", "/api/sync", "SYNC_AT"], ["report", "/api/report", "REPORT_AT"]];

export function parseJobs(env) {
  return SPEC.map(([name, path, key]) => {
    const value = env[key] ?? DEFAULTS[key];
    const m = String(value).match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (!m) throw new Error(`${key} must be HH:MM in UTC, for example ${DEFAULTS[key]}`);
    return { name, path, at: Number(m[1]) * 60 + Number(m[2]) };
  });
}

// Jobs whose UTC time has passed today and that have not run today. `ran` maps job name to the UTC day it last ran.
export function dueJobs(now, jobs, ran) {
  const day = now.toISOString().slice(0, 10);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  return jobs.filter(job => minute >= job.at && ran.get(job.name) !== day);
}
