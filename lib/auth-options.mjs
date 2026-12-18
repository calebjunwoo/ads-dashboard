/** Better Auth options shared by the app (lib/auth.ts) and `npm run db:migrate`, which creates its tables. */
export function authOptions(pool) {
  return {
    database: pool,
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true, minPasswordLength: 10, requireEmailVerification: false },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24, cookieCache: { enabled: true, maxAge: 60 * 5 } },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 30 },
    trustedOrigins: [process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"],
  };
}
