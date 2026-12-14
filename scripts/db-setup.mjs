import pg from "pg";
import { runMigrations } from "../lib/migrate.mjs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
// TLS settings come from DATABASE_URL (for example ?sslmode=verify-full), so certificates are verified by default.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const applied = await runMigrations(pool);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await pool.end();
}
