import { Prisma } from "@/generated/prisma/client";
import { getPrismaClient, withSerializable } from "@/integrations/prisma";
import { InventoryError } from "./errors";
import { reservationIdSchema, reservationSchema, stockChangeSchema, variantIdSchema } from "./validation";

type Tx = Prisma.TransactionClient;

async function lockInventory(tx: Tx, variantId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>
    `SELECT "id" FROM "Inventory" WHERE "variantId" = ${variantId}::uuid FOR UPDATE`;
  if (!rows[0]) throw new InventoryError("NOT_FOUND");
  return rows[0].id;
}

async function reservedUnits(tx: Tx, inventoryId: string, now: Date) {
  const result = await tx.stockReservation.aggregate({
    where: { inventoryId, status: "ACTIVE", expiresAt: { gt: now } },
    _sum: { quantity: true },
  });
  return result._sum.quantity ?? 0;
}

export async function getAvailableUnits(variantId: string) {
  variantId = variantIdSchema.parse(variantId);
  const inventory = await getPrismaClient().inventory.findUnique({
    where: { variantId }, select: { id: true, quantity: true },
  });
  if (!inventory) throw new InventoryError("NOT_FOUND");
  const reserved = await getPrismaClient().stockReservation.aggregate({
    where: { inventoryId: inventory.id, status: "ACTIVE", expiresAt: { gt: new Date() } },
    _sum: { quantity: true },
  });
  return Math.max(0, inventory.quantity - (reserved._sum.quantity ?? 0));
}

export async function getAvailabilityForVariants(variantIds: string[], prisma: Tx = getPrismaClient()) {
  if (variantIds.length === 0) return new Map<string, number>();
  const inventory = await prisma.inventory.findMany({
    where: { variantId: { in: variantIds } },
    select: { id: true, variantId: true, quantity: true },
  });
  return availabilityByVariant(prisma, inventory);
}

type StockRow = { id: string; variantId: string; quantity: number };

async function availabilityByVariant(prisma: Tx, inventory: StockRow[]) {
  const reserved = await prisma.stockReservation.groupBy({
    by: ["inventoryId"],
    where: { inventoryId: { in: inventory.map((row) => row.id) }, status: "ACTIVE", expiresAt: { gt: new Date() } },
    _sum: { quantity: true },
  });
  const amounts = new Map(reserved.map((row) => [row.inventoryId, row._sum.quantity ?? 0]));
  return new Map(inventory.map((row) => [row.variantId, Math.max(0, row.quantity - (amounts.get(row.id) ?? 0))]));
}

export async function listStockMovements(variantId: string, limit = 50) {
  variantId = variantIdSchema.parse(variantId);
  const inventory = await getPrismaClient().inventory.findUnique({ where: { variantId }, select: { id: true } });
  if (!inventory) throw new InventoryError("NOT_FOUND");
  return getPrismaClient().stockMovement.findMany({
    where: { inventoryId: inventory.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(limit, 1), 100),
  });
}

export async function changeStock(input: unknown) {
  const data = stockChangeSchema.parse(input);
  return withSerializable(async (tx) => {
    const inventoryId = await lockInventory(tx, data.variantId);
    const inventory = await tx.inventory.findUniqueOrThrow({ where: { id: inventoryId } });
    const next = inventory.quantity + data.delta;
    if (next < 0 || next < await reservedUnits(tx, inventoryId, new Date())) {
      throw new InventoryError("INSUFFICIENT_STOCK");
    }
    await tx.inventory.update({ where: { id: inventoryId }, data: { quantity: { increment: data.delta } } });
    return tx.stockMovement.create({ data: { inventoryId, delta: data.delta, reason: data.reason } });
  });
}

export async function reserveStock(input: unknown) {
  const data = reservationSchema.parse(input);
  if (data.expiresAt <= new Date()) throw new InventoryError("RESERVATION_EXPIRED");
  return withSerializable(async (tx) => {
    const [row] = await prepareReservations(tx, [data], data.expiresAt);
    return tx.stockReservation.create({ data: row });
  });
}

type ReservationLine = { variantId: string; quantity: number; orderItemId?: string };

async function prepareReservations(tx: Tx, lines: ReservationLine[], expiresAt: Date) {
  // All callers lock the same variants in the same order, regardless of cart order.
  const ids = lines.map(({ variantId }) => Prisma.sql`${variantId}::uuid`);
  const inventory = await tx.$queryRaw<StockRow[]>`
    SELECT "id", "variantId", "quantity" FROM "Inventory"
    WHERE "variantId" IN (${Prisma.join(ids)}) ORDER BY "variantId" FOR UPDATE`;
  const byVariant = new Map(inventory.map((row) => [row.variantId, row.id]));
  const available = await availabilityByVariant(tx, inventory);
  if (expiresAt <= new Date()) throw new InventoryError("RESERVATION_EXPIRED");
  return lines.map(({ variantId, quantity, orderItemId }) => {
    const id = variantId.toLowerCase();
    const inventoryId = byVariant.get(id);
    if (!inventoryId) throw new InventoryError("NOT_FOUND");
    const remaining = (available.get(id) ?? 0) - quantity;
    if (remaining < 0) throw new InventoryError("INSUFFICIENT_STOCK");
    available.set(id, remaining);
    return { inventoryId, quantity, expiresAt, orderItemId };
  });
}

export async function reserveOrderItems(tx: Tx, items: StockRow[], expiresAt: Date) {
  const lines = items.map(({ id, variantId, quantity }) => ({ orderItemId: id, variantId, quantity }));
  const data = await prepareReservations(tx, lines, expiresAt);
  await tx.stockReservation.createMany({ data });
}

export async function releaseOrderReservations(tx: Tx, orderId: string, expired: boolean) {
  const result = await tx.stockReservation.updateMany({
    where: { orderItem: { orderId }, status: "ACTIVE" },
    data: { status: expired ? "EXPIRED" : "RELEASED" },
  });
  return result.count;
}

async function transitionReservation(id: string, consume: boolean) {
  const prisma = getPrismaClient();
  const initial = await prisma.stockReservation.findUnique({
    where: { id }, select: { inventory: { select: { variantId: true } } },
  });
  if (!initial) throw new InventoryError("NOT_FOUND");
  return withSerializable(async (tx) => {
    const inventoryId = await lockInventory(tx, initial.inventory.variantId);
    const reservation = await tx.stockReservation.findUniqueOrThrow({ where: { id } });
    if (reservation.orderItemId) throw new InventoryError("ORDER_RESERVATION");
    if (reservation.status !== "ACTIVE") throw new InventoryError("RESERVATION_FINALIZED");
    const expired = reservation.expiresAt <= new Date();
    if (consume && expired) throw new InventoryError("RESERVATION_EXPIRED");
    if (consume) {
      const updated = await tx.inventory.updateMany({
        where: { id: inventoryId, quantity: { gte: reservation.quantity } },
        data: { quantity: { decrement: reservation.quantity } },
      });
      if (updated.count !== 1) throw new InventoryError("INSUFFICIENT_STOCK");
      await tx.stockMovement.create({
        data: { inventoryId, delta: -reservation.quantity, reason: "RESERVATION_CONSUMED" },
      });
    }
    return tx.stockReservation.update({
      where: { id },
      data: { status: consume ? "CONSUMED" : expired ? "EXPIRED" : "RELEASED" },
    });
  });
}

export async function consumeReservation(id: string) {
  return transitionReservation(reservationIdSchema.parse(id), true);
}

export async function releaseReservation(id: string) {
  return transitionReservation(reservationIdSchema.parse(id), false);
}

// Call explicitly when needed; no scheduled job is installed in this block.
export async function releaseExpiredReservations(limit = 100) {
  const expired = await getPrismaClient().stockReservation.findMany({
    where: { orderItemId: null, status: "ACTIVE", expiresAt: { lte: new Date() } },
    select: { id: true },
    take: Math.min(Math.max(limit, 1), 100),
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
  });
  let released = 0;
  for (const row of expired) {
    try {
      await releaseReservation(row.id);
      released++;
    } catch (error) {
      if (!(error instanceof InventoryError && error.code === "RESERVATION_FINALIZED")) throw error;
    }
  }
  return released;
}
