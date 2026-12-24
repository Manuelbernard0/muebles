import { z } from "zod";

const quantity = z.number().int().positive().max(2147483647);
export const variantIdSchema = z.uuid();
export const stockChangeSchema = z.strictObject({
  variantId: variantIdSchema,
  delta: z.number().int().min(-2147483647).max(2147483647).refine((value) => value !== 0),
  reason: z.string().trim().min(1).max(200),
});
export const reservationSchema = z.strictObject({
  variantId: variantIdSchema,
  quantity,
  expiresAt: z.date(),
});
export const reservationIdSchema = z.uuid();
