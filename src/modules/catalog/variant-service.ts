import { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/integrations/prisma";
import { getAvailableUnits, getAvailabilityForVariants } from "@/modules/inventory/service";
import { CatalogError } from "./errors";
import { productSummarySelect, publicVariantSelect, requireActiveProduct } from "./service";
import { createVariantSchema, updateVariantSchema, variantIdSchema } from "./variant-validation";

function variantWriteFailure(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") throw new CatalogError("CONFLICT", "SKU already exists");
    if (error.code === "P2003") throw new CatalogError("INVALID_RELATION", "Product does not exist");
    if (error.code === "P2025") throw new CatalogError("NOT_FOUND", "Variant not found");
  }
  throw error;
}

export async function createVariant(input: unknown) {
  const data = createVariantSchema.parse(input);
  await requireActiveProduct(data.productId);
  const prisma = getPrismaClient();
  if (await prisma.productVariant.findUnique({ where: { sku: data.sku }, select: { id: true } })) {
    throw new CatalogError("CONFLICT", "SKU already exists");
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.create({ data });
      await tx.inventory.create({ data: { variantId: variant.id } });
      return variant;
    });
  } catch (error) {
    variantWriteFailure(error);
  }
}

export async function listPublicVariantsByIds(ids: string[], db: Prisma.TransactionClient = getPrismaClient()) {
  return db.productVariant.findMany({
    where: { id: { in: ids }, product: { archivedAt: null } },
    select: { ...publicVariantSelect, sku: true, product: { select: productSummarySelect } },
  });
}

export async function getVariant(id: string) {
  const variantId = variantIdSchema.parse(id);
  const variant = await getPrismaClient().productVariant.findUnique({ where: { id: variantId } });
  if (!variant) throw new CatalogError("NOT_FOUND", "Variant not found");
  return { ...variant, availableUnits: await getAvailableUnits(variantId) };
}

export async function listVariantsByProduct(productId: string) {
  const id = variantIdSchema.parse(productId);
  await requireActiveProduct(id);
  const variants = await getPrismaClient().productVariant.findMany({
    where: { productId: id }, orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const availability = await getAvailabilityForVariants(variants.map((variant) => variant.id));
  return variants.map((variant) => ({ ...variant, availableUnits: availability.get(variant.id) ?? 0 }));
}

export async function updateVariant(id: string, input: unknown) {
  const variantId = variantIdSchema.parse(id);
  const data = updateVariantSchema.parse(input);
  const prisma = getPrismaClient();
  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId }, select: { productId: true },
  });
  if (!existing) throw new CatalogError("NOT_FOUND", "Variant not found");
  await requireActiveProduct(existing.productId);
  if (data.sku) {
    const duplicate = await prisma.productVariant.findUnique({ where: { sku: data.sku }, select: { id: true } });
    if (duplicate && duplicate.id !== variantId) throw new CatalogError("CONFLICT", "SKU already exists");
  }
  try {
    return await prisma.productVariant.update({ where: { id: variantId }, data });
  } catch (error) {
    variantWriteFailure(error);
  }
}
