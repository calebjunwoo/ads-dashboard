import { getMigrations } from "better-auth/db/migration";
import { authOptions } from "./auth-options.mjs";
import { runMigrations } from "./migrate.mjs";

/** Creates Better Auth's sign-in tables, then applies db/migrations, which refer to "user". Safe to run again. */
export async function setupDatabase(pool) {
  const auth = await getMigrations(authOptions(pool));
  const authTables = auth.toBeCreated.map(t => t.table);
  if (auth.toBeCreated.length || auth.toBeAdded.length) await auth.runMigrations();
  const applied = await runMigrations(pool);
  return { authTables, applied };
}
