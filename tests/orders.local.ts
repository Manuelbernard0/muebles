import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { category, inventoryIds, products, stock, variants } from "../scripts/test-fixtures";
import { cleanTestOrders, orderFixtures } from "../scripts/test-orders";
import { POST } from "../src/app/api/orders/route";
import { PrismaClient } from "../src/generated/prisma/client";
import { validateCart } from "../src/modules/cart/service";
import {
  consumeReservation, getAvailableUnits, releaseExpiredReservations, releaseReservation, reserveStock,
} from "../src/modules/inventory/service";
import { cancelOrder, createOrder, expirePendingOrders, getOrder } from "../src/modules/orders/service";

const [sample, second, third, otherKey] = orderFixtures;

async function post(body: unknown, key: string, status: number) {
  const response = await POST(new Request("http://localhost:3000/api/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  }));
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json));
  if (status >= 400) {
    assert.equal(json.data, null);
    assert.ok(json.error.code);
  } else {
    assert.equal(json.error, null);
    assert.deepEqual(Object.keys(json.data).sort(),
      ["currency", "expiresAt", "id", "shippingCents", "status", "subtotalCents", "totalCents"]);
  }
  return json;
}

test("guest orders on isolated in-memory PostgreSQL", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  const port = Number(server.getServerConn().split(":").at(-1));
  assert.ok(port > 0);
  const prisma = new PrismaClient({ adapter: new PrismaPg({
    host: "127.0.0.1", port, database: "postgres", user: "postgres", ssl: false, max: 1,
  }) });
  Object.assign(globalThis, { prisma });
  t.after(async () => {
    Reflect.deleteProperty(globalThis, "prisma");
    await prisma.$disconnect();
    await server.stop();
    await db.close();
  });
  for (const migration of readdirSync("prisma/migrations").filter((name) => /^\d/.test(name)).sort()) {
    await db.exec(readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"));
  }
  await prisma.category.create({ data: category });
  await prisma.product.createMany({ data: products });
  await prisma.productVariant.createMany({ data: variants });
  await prisma.inventory.createMany({ data: variants.map(({ id }, i) => ({
    id: inventoryIds[i], variantId: id, quantity: stock[i],
  })) });
  const clean = () => prisma.$transaction(cleanTestOrders, { isolationLevel: "Serializable" });
  const counts = () => Promise.all([
    prisma.customer.count(), prisma.address.count(), prisma.order.count(), prisma.orderItem.count(),
    prisma.stockReservation.count(), prisma.stockMovement.count(),
  ]);
  const { key, body } = sample;
  const [sofa, grey, natural] = variants;
  const single = { ...body, items: [body.items[0]] };

  await t.test("rejects invalid buyers, addresses, keys, quantities and client pricing", async () => {
    for (const invalid of [
      { ...body, buyer: { email: body.buyer.email } },
      { ...body, buyer: { ...body.buyer, email: "invalid" } },
      { ...body, shippingAddress: { ...body.shippingAddress, postalCode: "12" } },
      { ...body, shippingAddress: { ...body.shippingAddress, line1: " " } },
      { ...body, totalCents: 1 }, { ...body, status: "CONFIRMED" }, { ...body, items: [] },
      { ...body, items: [{ ...body.items[0], priceCents: 1 }] },
      ...[-1, 0, 1.5].map((quantity) => ({ ...body, items: [{ variantId: sofa.id, quantity }] })),
    ]) await post(invalid, key, 400);
    await post(body, "", 400);
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0, 0]);
  });

  await t.test("refuses missing, archived, unavailable and oversized carts", async () => {
    for (const variantId of [randomUUID(), natural.id]) {
      await post({ ...body, items: [{ variantId, quantity: 1 }] }, key, 409);
    }
    const line = { variantId: sofa.id, quantity: 3 };
    await post({ ...body, items: [line, line] }, key, 409);
    await prisma.product.update({ where: { id: sofa.productId }, data: { archivedAt: new Date() } });
    await post(body, key, 409);
    await prisma.product.update({ where: { id: sofa.productId }, data: { archivedAt: null } });
    await prisma.productVariant.update({ where: { id: sofa.id }, data: { priceCents: 2147483647 } });
    await post(body, key, 400);
    await prisma.productVariant.update({ where: { id: sofa.id }, data: { priceCents: sofa.priceCents } });
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0, 0]);
  });

  await t.test("a database failure on reservation insertion rolls back the whole order", async () => {
    await db.exec('ALTER TABLE "StockReservation" ADD CONSTRAINT fail_test CHECK (quantity <> 2)');
    await assert.rejects(createOrder(body, key), /fail_test/);
    await db.exec('ALTER TABLE "StockReservation" DROP CONSTRAINT fail_test');
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0, 0]);
  });

  await t.test("a serialization conflict at commit retries the complete transaction", async () => {
    await db.exec(`
      CREATE SEQUENCE test_attempt;
      CREATE FUNCTION test_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF nextval('test_attempt') = 1 THEN
          RAISE EXCEPTION 'test serialization failure' USING ERRCODE = '40001';
        END IF;
        RETURN NEW;
      END $$;
      CREATE CONSTRAINT TRIGGER test_conflict AFTER INSERT ON "Order"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_conflict();
    `);
    try {
      await createOrder(body, key);
      assert.deepEqual(await counts(), [1, 1, 1, 2, 2, 0]);
      assert.equal(await clean(), 1);
    } finally {
      await db.exec('DROP TRIGGER test_conflict ON "Order"');
    }
  });

  await t.test("creates one order on retries, reserves once and preserves snapshots", async () => {
    const start = Date.now();
    const { data } = await post(body, key, 201);
    assert.equal(data.status, "PENDING");
    assert.equal(data.subtotalCents, 2399700);
    assert.equal(data.shippingCents, null);
    assert.equal(data.totalCents, null);
    assert.ok(Date.parse(data.expiresAt) >= start + 900000 && Date.parse(data.expiresAt) <= Date.now() + 900000);
    const order = await getOrder(data.id);
    assert.equal(order.items.length, 2);
    for (const item of order.items) {
      assert.equal(item.reservation?.quantity, item.quantity);
      assert.deepEqual(item.reservation?.expiresAt, order.expiresAt);
      assert.equal(item.reservation?.status, "ACTIVE");
    }
    assert.equal(await getAvailableUnits(sofa.id), 4);
    assert.equal((await prisma.inventory.findUniqueOrThrow({ where: { variantId: sofa.id } })).quantity, 5);
    assert.equal((await validateCart({ items: [{ variantId: sofa.id, quantity: 5 }] })).canCheckout, false);
    const reservationId = order.items[0].reservation!.id;
    await assert.rejects(consumeReservation(reservationId), /ORDER_RESERVATION/);
    await assert.rejects(releaseReservation(reservationId), /ORDER_RESERVATION/);
    const split = { ...body.items[1], quantity: 1 };
    assert.deepEqual((await post({ ...body, items: [split, body.items[0], split] }, key, 200)).data, data);
    assert.equal((await post(single, key, 409)).error.code, "IDEMPOTENCY_CONFLICT");
    const buyer = { ...body.buyer, email: body.buyer.email.toUpperCase() };
    await post({ ...body, buyer }, otherKey.key, 429);
    assert.deepEqual(await counts(), [1, 1, 1, 2, 2, 0]);
    await prisma.productVariant.update({ where: { id: sofa.id }, data: { priceCents: 10, name: "Changed" } });
    await prisma.customer.update({ where: { id: order.customerId }, data: { fullName: "Changed" } });
    await prisma.address.updateMany({ where: { customerId: order.customerId }, data: { line1: "Changed" } });
    assert.deepEqual(await getOrder(data.id), order);
    assert.deepEqual((await post(body, key, 200)).data, data);
    await assert.rejects(clean(), /Unverified TEST/);
    assert.equal(await cancelOrder(data.id), true);
    assert.equal(await cancelOrder(data.id), false);
    assert.ok((await getOrder(data.id)).items.every((line) => line.reservation?.status === "RELEASED"));
    assert.equal(await getAvailableUnits(sofa.id), 5);
    assert.equal((await post(body, key, 200)).data.status, "CANCELLED");
    await prisma.productVariant.update({ where: { id: sofa.id }, data: { priceCents: sofa.priceCents, name: sofa.name } });
    await prisma.customer.update({ where: { id: order.customerId }, data: { fullName: body.buyer.fullName } });
    await prisma.address.updateMany({ where: { customerId: order.customerId }, data: { line1: body.shippingAddress.line1 } });
    const next = await createOrder(body, otherKey.key);
    assert.notEqual((await getOrder(next.order.id)).customerId, order.customerId);
    assert.equal(await clean(), 2);
  });

  async function makeDue(id: string) {
    const expiresAt = new Date(Date.now() - 1000);
    await prisma.order.update({ where: { id }, data: { expiresAt } });
    await prisma.stockReservation.updateMany({ where: { orderItem: { orderId: id } }, data: { expiresAt } });
  }

  await t.test("expiration releases once and permits a fresh guest with the same email", async () => {
    const first = await createOrder(body, key);
    assert.equal(await expirePendingOrders(), 0);
    await makeDue(first.order.id);
    assert.equal(await getAvailableUnits(sofa.id), 5);
    assert.equal(await releaseExpiredReservations(), 0);
    const next = await createOrder(body, otherKey.key);
    const expired = await getOrder(first.order.id);
    assert.equal(expired.status, "CANCELLED");
    assert.ok(expired.items.every((line) => line.reservation?.status === "EXPIRED"));
    await makeDue(next.order.id);
    assert.equal(await expirePendingOrders(), 1);
    assert.equal(await expirePendingOrders(), 0);
    assert.equal(await cancelOrder(next.order.id), false);
    assert.equal(await clean(), 2);
  });

  await t.test("overlapping requests cannot duplicate the order or sell the last units twice", async () => {
    // PGlite serializes SQL on one connection. Independent clients must also be checked on PostgreSQL.
    const sameKey = await Promise.all([createOrder(second.body, second.key), createOrder(second.body, second.key)]);
    assert.equal(sameKey[0].order.id, sameKey[1].order.id);
    assert.equal(sameKey.filter((result) => result.created).length, 1);
    assert.equal(await clean(), 1);
    const race = await Promise.allSettled([second, third].map((fixture) => createOrder(fixture.body, fixture.key)));
    assert.equal(race.filter((result) => result.status === "fulfilled").length, 1);
    assert.ok(race.some((result) => result.status === "rejected" && result.reason.code === "CART_UNAVAILABLE"));
    assert.equal(await getAvailableUnits(grey.id), 0);
    assert.deepEqual(await counts(), [1, 1, 1, 1, 1, 0]);
    assert.equal(await clean(), 1);
  });

  await t.test("foreign reservations roll back cleanup and standalone inventory still works", async () => {
    await createOrder(body, key);
    const standalone = await reserveStock({ variantId: grey.id, quantity: 1, expiresAt: new Date(Date.now() + 60000) });
    await assert.rejects(clean(), /unowned test data/);
    assert.deepEqual(await counts(), [1, 1, 1, 2, 3, 0]);
    await releaseReservation(standalone.id);
    await assert.rejects(releaseReservation(standalone.id), /RESERVATION_FINALIZED/);
    await prisma.stockReservation.delete({ where: { id: standalone.id } });
    assert.equal(await clean(), 1);
    assert.equal(await clean(), 0);
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0, 0]);
    assert.equal(await prisma.inventory.count(), 4);
    assert.equal(await prisma.productVariant.count(), 4);
    assert.equal(await prisma.product.count(), 2);
    assert.equal(await prisma.category.count(), 1);
  });
});
