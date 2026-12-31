import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/cart/validate/route";

const sofa = "11000000-0000-4000-8000-000000000004";
const natural = "11000000-0000-4000-8000-000000000006";
const nogal = "11000000-0000-4000-8000-000000000007";
const archived = "11000000-0000-4000-8000-00000000000a";
const missing = "11000000-0000-4000-8000-000000000099";
const table = { name: "[TEST] Mesa", slug: "test-mesa" };
const variants = [
  { id: nogal, name: "Nogal", color: "Nogal", finish: "Satinado", priceCents: 549900, product: table },
  { id: natural, name: "Natural", color: null, finish: null, priceCents: 499900, product: table },
  { id: sofa, name: "Azul mate", color: "Azul", finish: "Mate", priceCents: 1299900,
    product: { name: "[TEST] Sofá", slug: "test-sofa" } },
  { id: archived, name: "Private", color: null, finish: null, priceCents: 12, product: table },
];

function item(variantId: string, quantity: number) {
  return { variantId, quantity };
}

async function post(body: unknown, expectedStatus = 200) {
  const response = await POST(new Request("http://localhost:3000/api/cart/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  assert.equal(response.status, expectedStatus);
  const result = await response.json();
  if (expectedStatus === 200) assert.equal(result.error, null);
  if (expectedStatus === 400) {
    assert.deepEqual(result, { data: null, error: { code: "INVALID_REQUEST", message: "Invalid request" } });
  }
  return result.data;
}

test("cart validation with a read-only Prisma substitute", async (t) => {
  const stock = [
    { id: "sofa", variantId: sofa, quantity: 5 },
    { id: "natural", variantId: natural, quantity: 0 },
    { id: "nogal", variantId: nogal, quantity: 8 },
  ];
  let reserved = 0;
  const reads: string[][] = [];
  const db = {
    productVariant: {
      findMany({ where }: { where: { id: { in: string[] }, product: { archivedAt: null } } }) {
        reads.push(where.id.in);
        assert.equal(where.product.archivedAt, null);
        return variants.filter((v) => where.id.in.includes(v.id) && v.id !== archived);
      },
    },
    inventory: {
      findMany({ where }: { where: { variantId: { in: string[] } } }) {
        reads.push(where.variantId.in);
        return stock.filter((row) => where.variantId.in.includes(row.variantId));
      },
    },
    stockReservation: {
      groupBy({ where }: { where: { inventoryId: { in: string[] }, status: string, expiresAt: { gt: Date } } }) {
        reads.push(where.inventoryId.in);
        assert.equal(where.status, "ACTIVE");
        assert.ok(where.expiresAt.gt instanceof Date);
        return reserved ? [{ inventoryId: "sofa", _sum: { quantity: reserved } }] : [];
      },
    },
  };
  Object.assign(globalThis, { prisma: db });
  t.after(() => { Reflect.deleteProperty(globalThis, "prisma"); });

  await t.test("rejects malformed requests and client amounts before reading", async () => {
    for (const body of [
      "{", {}, { items: [] }, { items: [item("invalid", 1)] },
      ...[0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map((quantity) => ({ items: [{ variantId: sofa, quantity }] })),
      { items: [item(sofa, Number.MAX_SAFE_INTEGER), item(sofa, 1)] },
      { items: [{ ...item(sofa, 1), priceCents: 1 }] },
      { items: [item(sofa, 1)], subtotalCents: 1 },
    ]) await post(body, 400);
    assert.deepEqual(reads, []);
  });

  await t.test("batches reads, combines duplicates and returns public fields in request order", async () => {
    const body = { items: [item(sofa, 1), item(nogal, 1), item(sofa, 1)] };
    const data = await post(body);
    assert.deepEqual(reads, [[sofa, nogal], [nogal, sofa], ["sofa", "nogal"]]);
    assert.deepEqual(data.items[0], {
      variantId: sofa, product: { name: "[TEST] Sofá", slug: "test-sofa" },
      variantName: "Azul mate", color: "Azul", finish: "Mate", quantity: 2,
      unitPriceCents: 1299900, subtotalCents: 2599800, canPurchase: true, issue: null,
    });
    assert.equal(data.items.length, 2);
    assert.equal(data.subtotalCents, 3149700);
    assert.equal(data.canCheckout, true);
    assert.deepEqual(await post(body), data);
    assert.equal(stock[0].quantity, 5);
  });

  await t.test("only fully available lines count, including after reservations", async () => {
    reserved = 2;
    const data = await post({ items: [item(sofa, 2), item(sofa, 2), item(natural, 1), item(nogal, 1)] });
    assert.equal(data.canCheckout, false);
    assert.equal(data.subtotalCents, 549900);
    assert.equal(data.items[0].issue, "INSUFFICIENT_STOCK");
    assert.equal(data.items[0].quantity, 4);
    assert.equal(data.items[1].issue, "OUT_OF_STOCK");
    assert.equal((await post({ items: [item(sofa, 3)] })).canCheckout, true);
    reserved = 0;
  });

  await t.test("archived and unknown variants disclose no product details", async () => {
    const data = await post({ items: [item(archived, 1), item(archived.toUpperCase(), 1), item(missing, 1)] });
    assert.equal(data.items.length, 2);
    assert.equal(data.items[0].quantity, 2);
    assert.equal(data.canCheckout, false);
    assert.equal(data.subtotalCents, 0);
    for (const line of data.items) {
      assert.equal(line.issue, "VARIANT_NOT_FOUND");
      assert.equal(line.product, null);
      assert.equal(line.variantName, null);
      assert.equal(line.unitPriceCents, null);
      assert.equal(line.subtotalCents, null);
    }
  });

  await t.test("rejects unsafe line and cart subtotals", async () => {
    await post({ items: [item(sofa, Number.MAX_SAFE_INTEGER)] }, 400);
    for (const row of stock) row.quantity = 100000000;
    const large = variants.map((v) => ({ ...v, priceCents: 100000000 }));
    t.mock.method(db.productVariant, "findMany", () => large);
    await post({ items: [item(sofa, 50000000), item(nogal, 50000000)] }, 400);
  });
});
