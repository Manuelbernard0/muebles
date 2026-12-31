import type { Prisma } from "@/generated/prisma/client";
import { listPublicVariantsByIds } from "@/modules/catalog/variant-service";
import { getAvailabilityForVariants } from "@/modules/inventory/service";
import { cartSchema, centsSchema } from "./validation";

export async function validateCart(input: unknown) {
  const { items } = cartSchema.parse(input);
  const { cart } = await quoteCart(items);
  return cart;
}

export async function quoteCart(quantities: Map<string, number>, tx?: Prisma.TransactionClient) {
  const variants = await listPublicVariantsByIds([...quantities.keys()], tx);
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  const availability = await getAvailabilityForVariants([...byId.keys()], tx);

  let subtotalCents = 0;
  const items = Array.from(quantities, ([variantId, quantity]) => {
    const variant = byId.get(variantId);
    const units = availability.get(variantId) ?? 0;
    const issue = !variant ? "VARIANT_NOT_FOUND"
      : units === 0 ? "OUT_OF_STOCK"
      : quantity > units ? "INSUFFICIENT_STOCK"
      : null;
    const lineCents = variant ? centsSchema.parse(variant.priceCents * quantity) : null;
    if (issue === null && lineCents !== null) {
      subtotalCents = centsSchema.parse(subtotalCents + lineCents);
    }
    return {
      variantId,
      product: variant?.product ?? null,
      variantName: variant?.name ?? null,
      color: variant?.color ?? null,
      finish: variant?.finish ?? null,
      quantity,
      unitPriceCents: variant?.priceCents ?? null,
      subtotalCents: lineCents,
      canPurchase: issue === null,
      issue,
    };
  });
  const cart = { items, subtotalCents, canCheckout: items.every((item) => item.canPurchase) };
  return { cart, variants: byId };
}
