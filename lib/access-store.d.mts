import type { Pool } from "pg";
import type { Role } from "./access-core.mjs";
export function memberRole(pool: Pool, userId: string): Promise<Role | null>;
export function createInvite(pool: Pool, input: { email: string; role: "editor" | "viewer"; createdBy: string; days?: number }): Promise<string>;
export function acceptInvite(pool: Pool, token: string, user: { id: string; email: string }): Promise<Role>;
export function setRole(pool: Pool, userId: string, role: Role | "removed"): Promise<void>;
export function listMembers(pool: Pool): Promise<{ members: Array<Record<string, any>>; invites: Array<Record<string, any>> }>;
