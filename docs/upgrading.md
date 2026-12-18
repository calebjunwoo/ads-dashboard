# Upgrading

Every database change is a numbered file in `db/migrations`. `npm run db:migrate` applies the ones a database has not seen, in order, and records them in `schema_migrations`. Migrations add tables and columns or widen a check; none removes or renames anything, so a new version can run against a database migrated for it while the old version is still serving.

Order of steps:

1. Back up the database.
2. Run `npm run db:migrate` against it (Docker Compose does this for you).
3. Deploy the new version.

Release notes for each version are in [CHANGELOG.md](../CHANGELOG.md), including any step beyond these three.
