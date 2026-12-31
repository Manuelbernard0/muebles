import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getPrismaClient, withSerializable } from "@/integrations/prisma";
import { quoteCart } from "@/modules/cart/service";
import { InventoryError } from "@/modules/inventory/errors";
import { releaseOrderReservations, reserveOrderItems } from "@/modules/inventory/service";
import { OrderError } from "./errors";
import { createOrderSchema, idempotencyKeySchema, orderIdSchema } from "./validation";

const reservationMs = 15 * 60 * 1000;
const receipt = {
  id: true, status: true, expiresAt: true, currency: true,
  subtotalCents: true, shippingCents: true, totalCents: true,
} satisfies Prisma.OrderSelect;

type Tx = Prisma.TransactionClient;

export async function getOrder(id: string) {
  const order = await getPrismaClient().order.findUnique({
    where: { id: orderIdSchema.parse(id) },
    include: { items: { include: { reservation: true } } },
  });
  if (!order) throw new OrderError("ORDER_NOT_FOUND");
  return order;
}

async function closePending(tx: Tx, id: string, expiredOnly: boolean) {
  const order = await tx.order.findUnique({
    where: { id }, select: { status: true, expiresAt: true, _count: { select: { items: true } } },
  });
  if (!order) throw new OrderError("ORDER_NOT_FOUND");
  if (order.status === "CANCELLED") return false;
  if (order.status !== "PENDING") throw new OrderError("INVALID_TRANSITION");
  const expired = order.expiresAt <= new Date();
  if (expiredOnly && !expired) return false;
  const changed = await tx.order.updateMany({
    where: { id, status: "PENDING" }, data: { status: "CANCELLED" },
  });
  if (!changed.count) return false;
  const released = await releaseOrderReservations(tx, id, expired);
  if (released !== order._count.items) throw new OrderError("INVALID_TRANSITION");
  return true;
}

export async function cancelOrder(id: string) {
  const orderId = orderIdSchema.parse(id);
  return withSerializable((tx) => closePending(tx, orderId, false));
}

export async function expirePendingOrders() {
  const due = await getPrismaClient().order.findMany({
    where: { status: "PENDING", expiresAt: { lte: new Date() } }, select: { id: true },
  });
  let expired = 0;
  for (const { id } of due) {
    if (await withSerializable((tx) => closePending(tx, id, true))) expired++;
  }
  return expired;
}

async function replay(tx: Tx, idempotencyKey: string, hash: string) {
  const existing = await tx.order.findUnique({
    where: { idempotencyKey }, select: { ...receipt, requestHash: true },
  });
  if (!existing) return null;
  const { requestHash, ...order } = existing;
  if (requestHash !== hash) throw new OrderError("IDEMPOTENCY_CONFLICT");
  if (order.status === "PENDING" && order.expiresAt <= new Date()) {
    await closePending(tx, order.id, true);
    order.status = "CANCELLED";
  }
  return { order, created: false };
}

export async function createOrder(input: unknown, key: unknown) {
  const idempotencyKey = idempotencyKeySchema.parse(key);
  const { buyer, shippingAddress: address, items } = createOrderSchema.parse(input);
  // Zod normalizes the fields. The order of lines and splitting a quantity do not change the request.
  const sorted = [...items].sort(([a], [b]) => a.localeCompare(b));
  const requestHash = createHash("sha256").update(JSON.stringify([buyer, address, sorted])).digest("hex");

  try {
    return await withSerializable(async (tx) => {
      const previous = await replay(tx, idempotencyKey, requestHash);
      if (previous) return previous;
      const pending = await tx.order.findFirst({
        where: { buyerEmail: buyer.email, status: "PENDING" }, select: { id: true },
      });
      if (pending && !await closePending(tx, pending.id, true)) throw new OrderError("ORDER_LIMIT");

      const { cart, variants } = await quoteCart(items, tx);
      if (!cart.canCheckout) throw new OrderError("CART_UNAVAILABLE");
      const subtotalCents = z.int32().nonnegative().parse(cart.subtotalCents);
      const lines = cart.items.map(({ variantId, quantity, subtotalCents: totalCents }) => {
        const variant = variants.get(variantId);
        if (!variant || totalCents === null) throw new OrderError("CART_UNAVAILABLE");
        return {
          variantId, quantity, totalCents, unitCents: variant.priceCents, sku: variant.sku,
          productName: variant.product.name, variantName: variant.name,
          color: variant.color, finish: variant.finish,
        };
      });
      const { items: savedItems, ...order } = await tx.order.create({
        data: {
          idempotencyKey, requestHash, subtotalCents,
          expiresAt: new Date(Date.now() + reservationMs),
          customer: { create: { ...buyer, addresses: { create: address } } },
          buyerEmail: buyer.email, buyerFullName: buyer.fullName, buyerPhone: buyer.phone,
          shippingRecipient: address.recipient, shippingLine1: address.line1, shippingLine2: address.line2,
          shippingCity: address.city, shippingState: address.state, shippingPostalCode: address.postalCode,
          shippingCountry: address.country, shippingPhone: address.phone,
          items: { createMany: { data: lines } },
        },
        select: { ...receipt, items: { select: { id: true, variantId: true, quantity: true } } },
      });
      await reserveOrderItems(tx, savedItems, order.expiresAt);
      return { order, created: true };
    });
  } catch (error) {
    if (error instanceof InventoryError) throw new OrderError("CART_UNAVAILABLE");
    // A concurrent request can win either unique index after the snapshot was taken.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return withSerializable(async (tx) => {
        const previous = await replay(tx, idempotencyKey, requestHash);
        if (previous) return previous;
        const pending = await tx.order.findFirst({
          where: { buyerEmail: buyer.email, status: "PENDING" }, select: { id: true },
        });
        if (pending) throw new OrderError("ORDER_LIMIT");
        throw error;
      });
    }
    throw error;
  }
}
