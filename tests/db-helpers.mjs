// Shared by the tests that need a real Postgres (TEST_DATABASE_URL).
export async function addUser(pool, id) {
  await pool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $1, $1 || '@example.com', false) ON CONFLICT DO NOTHING`,
    [id],
  );
}
