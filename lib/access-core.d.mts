export type Role = "owner" | "editor" | "viewer";
export function roleAllows(role: string | null | undefined, needed: Role): boolean;
