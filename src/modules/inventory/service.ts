import { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/integrations/prisma";
import { InventoryError } from "./errors";
import { reservationIdSchema, reservationSchema, stockChangeSchema, variantIdSchema } from "./validation";

type Tx = Prisma.TransactionClient;

async function withSerializable<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  const prisma = getPrismaClient();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") || attempt === 2) {
        throw error;
      }
    }
  }
  throw new Error("Transaction retry exhausted");
}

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

export async function getAvailabilityForVariants(variantIds: string[]) {
  if (variantIds.length === 0) return new Map<string, number>();
  const prisma = getPrismaClient();
  const inventory = await prisma.inventory.findMany({
    where: { variantId: { in: variantIds } },
    select: { id: true, variantId: true, quantity: true },
  });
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
    if (data.expiresAt <= new Date()) throw new InventoryError("RESERVATION_EXPIRED");
    const inventoryId = await lockInventory(tx, data.variantId);
    const inventory = await tx.inventory.findUniqueOrThrow({ where: { id: inventoryId } });
    const available = inventory.quantity - await reservedUnits(tx, inventoryId, new Date());
    if (available < data.quantity) throw new InventoryError("INSUFFICIENT_STOCK");
    return tx.stockReservation.create({ data: { inventoryId, quantity: data.quantity, expiresAt: data.expiresAt } });
  });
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
    where: { status: "ACTIVE", expiresAt: { lte: new Date() } },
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
