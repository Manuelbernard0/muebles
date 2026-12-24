import { z } from "zod";

const positiveDimension = z.number().int().positive().max(2147483647);
const fields = z.strictObject({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]*$/).max(64),
  name: z.string().trim().min(1).max(200),
  color: z.string().trim().min(1).max(100).nullable().optional(),
  finish: z.string().trim().min(1).max(100).nullable().optional(),
  priceCents: z.number().int().nonnegative().max(2147483647),
  lengthMm: positiveDimension.nullable().optional(),
  widthMm: positiveDimension.nullable().optional(),
  heightMm: positiveDimension.nullable().optional(),
  weightGrams: positiveDimension.nullable().optional(),
});

export const createVariantSchema = fields.extend({ productId: z.uuid() });
export const updateVariantSchema = fields.partial().refine(
  (value) => Object.keys(value).length > 0,
  "At least one field is required",
);
export const variantIdSchema = z.uuid();
