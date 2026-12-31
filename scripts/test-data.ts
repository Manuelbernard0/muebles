import { PrismaClient, Prisma } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTestDatabaseUrl } from "./test-db-guard";
import { assertNoForeignCommercialData } from "./test-data-safety";
import { category, products, variants, stock, inventoryIds, fixtureIds } from "./test-fixtures";

const url = getTestDatabaseUrl();

const mode = process.argv[2];
if (mode !== "seed" && mode !== "clean") throw new Error("Expected seed or clean");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 1 }) });

function sameFields(actual: Record<string, unknown>, expected: Record<string, unknown>) {
  return Object.entries(expected).every(([key, value]) => actual[key] === value);
}

async function seed() {
  return prisma.$transaction(async (tx) => {
    await assertNoForeignCommercialData(tx, fixtureIds);
    const [foundCategory, foundProducts, foundVariants, foundInventory] = await Promise.all([
      tx.category.findMany({ where: { OR: [{ id: category.id }, { slug: category.slug }] } }),
      tx.product.findMany({ where: { OR: [{ id: { in: products.map((row) => row.id) } }, { slug: { in: products.map((row) => row.slug) } }] } }),
      tx.productVariant.findMany({ where: { OR: [{ id: { in: variants.map((row) => row.id) } }, { sku: { in: variants.map((row) => row.sku) } }] } }),
      tx.inventory.findMany({ where: { OR: [{ id: { in: inventoryIds } }, { variantId: { in: variants.map((row) => row.id) } }] } }),
    ]);
    const found = [foundCategory.length, foundProducts.length, foundVariants.length, foundInventory.length];
    if (found.every((count) => count === 0)) {
      await tx.category.create({ data: category });
      for (const row of products) await tx.product.create({ data: row });
      for (const [index, row] of variants.entries()) {
        await tx.productVariant.create({ data: row });
        await tx.inventory.create({ data: { id: inventoryIds[index], variantId: row.id, quantity: stock[index] } });
        if (stock[index] > 0) {
          await tx.stockMovement.create({ data: { inventoryId: inventoryIds[index], delta: stock[index], reason: "TEST_INITIAL" } });
        }
      }
      return "created";
    }
    const complete =
      foundCategory.length === 1 && sameFields(foundCategory[0], category) &&
      foundProducts.length === products.length && products.every((row) => foundProducts.some((item) => sameFields(item, row))) &&
      foundVariants.length === variants.length && variants.every((row) => foundVariants.some((item) => sameFields(item, row))) &&
      foundInventory.length === inventoryIds.length &&
      inventoryIds.every((id, index) => foundInventory.some((item) => item.id === id && item.variantId === variants[index].id));
    if (!complete) throw new Error("Conflicting or partial test data; no records changed");
    return "already present";
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function clean() {
  return prisma.$transaction(async (tx) => {
    await assertNoForeignCommercialData(tx, fixtureIds);
    const [foundCategory, foundProducts, foundVariants, foundInventory] = await Promise.all([
      tx.category.findMany({ where: { id: category.id } }),
      tx.product.findMany({ where: { id: { in: products.map((row) => row.id) } } }),
      tx.productVariant.findMany({ where: { id: { in: variants.map((row) => row.id) } } }),
      tx.inventory.findMany({ where: { id: { in: inventoryIds } } }),
    ]);
    if (foundCategory.length + foundProducts.length + foundVariants.length + foundInventory.length === 0) return "already clean";
    if (
      foundCategory.length !== 1 || !sameFields(foundCategory[0], category) ||
      foundProducts.length !== products.length || !products.every((row) => foundProducts.some((item) => sameFields(item, row))) ||
      foundVariants.length !== variants.length || !variants.every((row) => foundVariants.some((item) => sameFields(item, row))) ||
      foundInventory.length !== inventoryIds.length ||
      !inventoryIds.every((id, index) => foundInventory.some((item) => item.id === id && item.variantId === variants[index].id))
    ) throw new Error("Test data ownership check failed; no records changed");

    const [otherProducts, orderItems, images, packages, movements, reservations] = await Promise.all([
      tx.product.count({ where: { categoryId: category.id, id: { notIn: products.map((row) => row.id) } } }),
      tx.orderItem.count({ where: { variantId: { in: variants.map((row) => row.id) } } }),
      tx.productImage.count({ where: { OR: [{ productId: { in: products.map((row) => row.id) } }, { variantId: { in: variants.map((row) => row.id) } }] } }),
      tx.package.count({ where: { variantId: { in: variants.map((row) => row.id) } } }),
      tx.stockMovement.findMany({ where: { inventoryId: { in: inventoryIds } }, select: { reason: true } }),
      tx.stockReservation.count({ where: { inventoryId: { in: inventoryIds } } }),
    ]);
    if (otherProducts || orderItems || images || packages || reservations ||
        movements.some((row) => !row.reason.startsWith("TEST") && row.reason !== "RESERVATION_CONSUMED")) {
      throw new Error("Foreign dependencies or active reservations found; no records changed");
    }
    await tx.stockMovement.deleteMany({ where: { inventoryId: { in: inventoryIds } } });
    await tx.inventory.deleteMany({ where: { id: { in: inventoryIds } } });
    await tx.productVariant.deleteMany({ where: { id: { in: variants.map((row) => row.id) } } });
    await tx.product.deleteMany({ where: { id: { in: products.map((row) => row.id) } } });
    await tx.category.delete({ where: { id: category.id } });
    return "cleaned";
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function main() {
  try {
    console.log(mode === "seed" ? await seed() : await clean());
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
