import type { Prisma } from "../src/generated/prisma/client";
import { assertNoForeignCommercialData } from "./test-data-safety";
import { fixtureIds, inventoryIds, products, variants } from "./test-fixtures";

const shippingAddress = {
  recipient: "[TEST] Invitado", line1: "[TEST] Calle 7", city: "Puebla",
  state: "Puebla", postalCode: "72000", country: "MX",
};
const mixed = [{ variantId: variants[0].id, quantity: 1 }, { variantId: variants[3].id, quantity: 2 }];
const lastUnits = [{ variantId: variants[1].id, quantity: 2 }];

export const orderFixtures = [1, 2, 3, 4].map((n) => ({
  key: `71000000-0000-4000-8000-00000000000${n}`,
  body: {
    buyer: { fullName: "[TEST] Invitado", email: `test-order-${n === 4 ? 1 : n}@example.com` },
    shippingAddress,
    items: n === 1 || n === 4 ? mixed : lastUnits,
  },
}));

export async function cleanTestOrders(tx: Prisma.TransactionClient) {
  const orders = await tx.order.findMany({
    where: { idempotencyKey: { in: orderFixtures.map((fixture) => fixture.key) } },
    include: {
      customer: { include: { addresses: true, _count: { select: { orders: true } } } },
      items: { include: { reservation: { include: { inventory: true } } } },
      _count: { select: { payments: true, shipments: true } },
    },
  });
  const conflict = new Error("Unverified TEST order or dependencies; cleanup aborted");
  const catalog = await tx.productVariant.findMany({
    where: { id: { in: fixtureIds.variants } }, select: { id: true, sku: true, productId: true },
  });
  for (const order of orders) {
    const fixture = orderFixtures.find(({ key }) => key === order.idempotencyKey);
    if (!fixture) throw conflict;
    const { buyer, items, shippingAddress: ship } = fixture.body;
    const { customer, _count } = order;
    const [address] = customer.addresses;
    if (
      !["PENDING", "CANCELLED"].includes(order.status) || _count.payments || _count.shipments ||
      order.totalCents !== null || order.shippingCents !== null ||
      order.buyerEmail !== buyer.email || order.buyerFullName !== buyer.fullName || order.buyerPhone !== null ||
      customer.userId !== null || customer._count.orders !== 1 || customer.email !== buyer.email ||
      customer.fullName !== buyer.fullName || customer.phone !== null || customer.addresses.length !== 1 ||
      address.recipient !== ship.recipient || address.line1 !== ship.line1 || address.line2 !== null ||
      address.city !== ship.city || address.state !== ship.state || address.country !== ship.country ||
      address.postalCode !== ship.postalCode || address.phone !== null ||
      order.shippingRecipient !== ship.recipient || order.shippingLine1 !== ship.line1 || order.shippingLine2 !== null ||
      order.shippingCity !== ship.city || order.shippingState !== ship.state || order.shippingCountry !== ship.country ||
      order.shippingPostalCode !== ship.postalCode || order.shippingPhone !== null || order.items.length !== items.length
    ) throw conflict;
    for (const expected of items) {
      const line = order.items.find((row) => row.variantId === expected.variantId);
      const index = variants.findIndex((variant) => variant.id === expected.variantId);
      const variant = variants[index];
      const reservation = line?.reservation;
      if (
        !line || !reservation || line.quantity !== expected.quantity || line.sku !== variant.sku ||
        !catalog.some((v) => v.id === variant.id && v.sku === variant.sku && v.productId === variant.productId) ||
        line.productName !== products.find((p) => p.id === variant.productId)?.name ||
        line.variantName !== variant.name || line.color !== variant.color || line.finish !== variant.finish ||
        line.unitCents !== variant.priceCents || line.totalCents !== variant.priceCents * expected.quantity ||
        reservation.inventoryId !== inventoryIds[index] || reservation.inventory.variantId !== expected.variantId ||
        reservation.quantity !== expected.quantity || reservation.expiresAt.getTime() !== order.expiresAt.getTime() ||
        (order.status === "PENDING" ? reservation.status !== "ACTIVE" : !["EXPIRED", "RELEASED"].includes(reservation.status))
      ) throw conflict;
    }
    if (order.subtotalCents !== order.items.reduce((sum, line) => sum + line.totalCents, 0)) throw conflict;
  }

  const orderIds = orders.map((order) => order.id);
  const customerIds = orders.map((order) => order.customerId);
  const itemIds = orders.flatMap((order) => order.items.map((line) => line.id));
  if (orderIds.length) {
    await tx.stockReservation.deleteMany({ where: { orderItemId: { in: itemIds } } });
    await tx.orderItem.deleteMany({ where: { id: { in: itemIds } } });
    await tx.order.deleteMany({ where: { id: { in: orderIds } } });
    await tx.address.deleteMany({ where: { id: { in: orders.map((order) => order.customer.addresses[0].id) } } });
    await tx.customer.deleteMany({ where: { id: { in: customerIds } } });
  }
  // Reuse the original guard before commit. Any unowned data rolls the whole transaction back.
  await assertNoForeignCommercialData(tx, fixtureIds);
  return orderIds.length;
}
