import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { authOptions } from "@/lib/auth-options.mjs";
import { pool } from "@/lib/db";

export const auth = betterAuth({ ...authOptions(pool), plugins: [nextCookies()] });
