import { z } from "zod";

const ConsentValue = z.enum(["granted", "denied"]);

export const UserSchema = z
  .object({
    email: z.string().optional(),
    phone: z.string().optional(),
    country: z.string().length(2).optional(),
    external_id: z.string().optional(),
    client_ip: z.string().optional(),
    user_agent: z.string().optional(),
    fbp: z.string().optional(),
    fbc: z.string().optional(),
    gclid: z.string().optional(),
    ga_client_id: z.string().optional(),
  })
  .strict();

export const EventSchema = z
  .object({
    schema_version: z.literal(1),
    event_id: z.string().min(1).max(128),
    event_name: z.enum(["Purchase", "Lead", "CompleteRegistration"]),
    event_time: z.number().int().positive(),
    source: z.enum(["web", "server", "crm"]),
    page_url: z.string().url().optional(),
    user: UserSchema,
    consent: z.object({ ad_storage: ConsentValue, ad_user_data: ConsentValue }),
    /** The campaign idea that first brought this person. Kept here; no destination receives it. */
    idea_id: z
      .string()
      .regex(/^[A-Z]{2,4}\d{3}$/)
      .optional(),
    value: z.number().nonnegative().optional(),
    currency: z.string().length(3).optional(),
  })
  .superRefine((event, ctx) => {
    if (event.event_name === "Purchase" && (event.value === undefined || !event.currency)) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "Purchase needs value and currency",
      });
    }
  });

export type TrackingEvent = z.infer<typeof EventSchema>;

export type ParseResult = { ok: true; event: TrackingEvent } | { ok: false; reason: string };

/** Validate an incoming event. The reason names fields and rules only, never the values sent. */
export function parseEvent(input: unknown): ParseResult {
  const result = EventSchema.safeParse(input);
  if (result.success) return { ok: true, event: result.data };
  const reason = result.error.issues
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.code === "custom" ? i.message : i.code}`)
    .join("; ");
  return { ok: false, reason };
}
