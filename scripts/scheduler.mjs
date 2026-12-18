// Runs the daily sync and the report check in Docker installs, where nothing else calls the cron routes.
// Vercel installs use vercel.json instead and do not need this.
import { dueJobs, parseJobs } from "../lib/scheduler-core.mjs";

const base = (process.env.APP_INTERNAL_URL ?? "http://app:3000").replace(/\/$/, "");
const secret = process.env.CRON_SECRET;
if (!secret || secret.length < 16) throw new Error("CRON_SECRET must be set (16+ characters)");
const jobs = parseJobs(process.env);
const ran = new Map();

async function run(job) {
  ran.set(job.name, new Date().toISOString().slice(0, 10));
  try {
    const res = await fetch(base + job.path, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(10 * 60_000) });
    console.log(`${new Date().toISOString()} ${job.name}: HTTP ${res.status}`);
  } catch (error) {
    // Logged and retried tomorrow; the sync re-pulls the last 7 days anyway.
    console.error(`${new Date().toISOString()} ${job.name} failed: ${error instanceof Error ? error.message : error}`);
  }
}

console.log(`Scheduler: ${jobs.map(j => `${j.name} at ${String(Math.floor(j.at / 60)).padStart(2, "0")}:${String(j.at % 60).padStart(2, "0")} UTC`).join(", ")}`);
for (;;) {
  for (const job of dueJobs(new Date(), jobs, ran)) await run(job);
  await new Promise(resolve => setTimeout(resolve, 30_000));
}
