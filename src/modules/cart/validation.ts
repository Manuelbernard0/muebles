import { z } from "zod";
import { variantIdSchema } from "@/modules/catalog/variant-validation";

const itemSchema = z.strictObject({
  variantId: variantIdSchema.toLowerCase(),
  quantity: z.int().positive(),
});

export const cartItemsSchema = z.array(itemSchema).nonempty().transform((items, ctx) => {
  const quantities = new Map<string, number>();
  for (const item of items) {
    const total = (quantities.get(item.variantId) ?? 0) + item.quantity;
    if (!Number.isSafeInteger(total)) {
      ctx.addIssue({ code: "custom", message: "Unsafe combined quantity" });
      return z.NEVER;
    }
    quantities.set(item.variantId, total);
  }
  return quantities;
});

export const cartSchema = z.strictObject({ items: cartItemsSchema });
export const centsSchema = z.int().nonnegative();
