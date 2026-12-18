import type { Pool } from "pg";
export function setupDatabase(pool: Pool): Promise<{ authTables: string[]; applied: string[] }>;
