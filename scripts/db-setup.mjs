import pg from "pg";
import { getMigrations } from "better-auth/db/migration";
import { authOptions } from "../lib/auth-options.mjs";
import { runMigrations } from "../lib/migrate.mjs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
// TLS settings come from DATABASE_URL (for example ?sslmode=verify-full), so certificates are verified by default.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  // Sign-in tables first: the app's own tables refer to "user".
  const auth = await getMigrations(authOptions(pool));
  if (auth.toBeCreated.length || auth.toBeAdded.length) {
    await auth.runMigrations();
    console.log(`Sign-in tables ready: ${auth.toBeCreated.map(t => t.table).join(", ") || "columns added"}`);
  }
  const applied = await runMigrations(pool);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await pool.end();
}
