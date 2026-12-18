import assert from "node:assert/strict";
import test from "node:test";
import { dueJobs, parseJobs } from "../lib/scheduler-core.mjs";

const jobs = parseJobs({ SYNC_AT: "19:17", REPORT_AT: "21:41" });

test("reads HH:MM times in UTC and rejects anything else", () => {
  assert.deepEqual(jobs, [{ name: "sync", path: "/api/sync", at: 19 * 60 + 17 }, { name: "report", path: "/api/report", at: 21 * 60 + 41 }]);
  assert.deepEqual(parseJobs({}).map(j => j.at), [19 * 60 + 17, 21 * 60 + 41]);
  for (const bad of ["7pm", "24:00", "19:60", "1917", ""]) {
    assert.throws(() => parseJobs({ SYNC_AT: bad }), /SYNC_AT must be HH:MM/);
  }
});

test("a job is due once per UTC day, after its time", () => {
  const ran = new Map();
  assert.deepEqual(dueJobs(new Date("2026-12-18T19:16:59Z"), jobs, ran), []);
  assert.deepEqual(dueJobs(new Date("2026-12-18T19:17:00Z"), jobs, ran).map(j => j.name), ["sync"]);
  ran.set("sync", "2026-12-18");
  assert.deepEqual(dueJobs(new Date("2026-12-18T20:00:00Z"), jobs, ran), []);
  assert.deepEqual(dueJobs(new Date("2026-12-18T23:59:00Z"), jobs, ran).map(j => j.name), ["report"]);
  ran.set("report", "2026-12-18");
  assert.deepEqual(dueJobs(new Date("2026-12-19T00:30:00Z"), jobs, ran), []);
  assert.deepEqual(dueJobs(new Date("2026-12-19T19:20:00Z"), jobs, ran).map(j => j.name), ["sync"]);
});

test("after a restart late in the day, missed jobs run once", () => {
  assert.deepEqual(dueJobs(new Date("2026-12-18T22:00:00Z"), jobs, new Map()).map(j => j.name), ["sync", "report"]);
});
