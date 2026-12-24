import type { Prisma } from "../src/generated/prisma/client";

type FixtureIds = {
  categories: string[];
  products: string[];
  variants: string[];
  inventories: string[];
};

export async function assertNoForeignCommercialData(tx: Prisma.TransactionClient, ids: FixtureIds) {
  const foreignRows = await Promise.all([
    tx.category.findFirst({ where: { id: { notIn: ids.categories } }, select: { id: true } }),
    tx.product.findFirst({ where: { id: { notIn: ids.products } }, select: { id: true } }),
    tx.productVariant.findFirst({ where: { id: { notIn: ids.variants } }, select: { id: true } }),
    tx.inventory.findFirst({ where: { id: { notIn: ids.inventories } }, select: { id: true } }),
    tx.productImage.findFirst({ select: { id: true } }),
    tx.package.findFirst({ select: { id: true } }),
    tx.stockMovement.findFirst({ where: { inventoryId: { notIn: ids.inventories } }, select: { id: true } }),
    tx.stockReservation.findFirst({ select: { id: true } }),
    tx.customer.findFirst({ select: { id: true } }),
    tx.address.findFirst({ select: { id: true } }),
    tx.order.findFirst({ select: { id: true } }),
    tx.orderItem.findFirst({ select: { id: true } }),
    tx.payment.findFirst({ select: { id: true } }),
    tx.shipment.findFirst({ select: { id: true } }),
    tx.webhookEvent.findFirst({ select: { id: true } }),
  ]);
  if (foreignRows.some(Boolean)) {
    throw new Error("Commercial or unowned test data exists; no records changed");
  }
  const movements = await tx.stockMovement.findMany({
    where: { inventoryId: { in: ids.inventories } },
    select: { reason: true },
  });
  if (movements.some((row) => !row.reason.startsWith("TEST") && row.reason !== "RESERVATION_CONSUMED")) {
    throw new Error("Unowned stock movements exist; no records changed");
  }
}
