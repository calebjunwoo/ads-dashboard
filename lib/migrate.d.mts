import type { Pool } from "pg";
export function runMigrations(pool: Pool, dir?: string): Promise<string[]>;
