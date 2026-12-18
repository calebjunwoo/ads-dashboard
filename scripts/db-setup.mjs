import pg from "pg";
import { setupDatabase } from "../lib/db-setup.mjs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
// TLS settings come from DATABASE_URL (for example ?sslmode=verify-full), so certificates are verified by default.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const { authTables, applied } = await setupDatabase(pool);
  if (authTables.length) console.log(`Sign-in tables ready: ${authTables.join(", ")}`);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await pool.end();
}
