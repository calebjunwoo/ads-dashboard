export interface Job { name: string; path: string; at: number }
export function parseJobs(env: Record<string, string | undefined>): Job[];
export function dueJobs(now: Date, jobs: Job[], ran: Map<string, string>): Job[];
