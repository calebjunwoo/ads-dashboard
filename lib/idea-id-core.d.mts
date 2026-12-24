export type LinkStatus = "linked" | "name_only" | "link_only" | "conflict" | "none" | "unchecked";
export const LINK_PARAMS: string[];
export function ideaIn(text: unknown): string | null;
export function validIdeaId(value: unknown): string;
export function resolveIdea(input: { names: Array<string | null | undefined>; links: Array<string | null | undefined> | null }): { ideaId: string | null; nameId: string | null; linkId: string | null; status: LinkStatus };
