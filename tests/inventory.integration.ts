import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { getTestDatabaseUrl } from "../scripts/test-db-guard";
import { assertNoForeignCommercialData } from "../scripts/test-data-safety";

async function main() {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = getTestDatabaseUrl();
  const { createVariant } = await import("../src/modules/catalog/variant-service");
  const { listPublicProducts } = await import("../src/modules/catalog/service");
  const { productQuerySchema } = await import("../src/modules/catalog/validation");
  const inventory = await import("../src/modules/inventory/service");
  const { getPrismaClient } = await import("../src/integrations/prisma");

  const sofaId = "11000000-0000-4000-8000-000000000002";
  const variantId = "11000000-0000-4000-8000-000000000005";
  const activeIds: string[] = [];
  const createdIds: string[] = [];

  try {
    await getPrismaClient().$transaction(async (tx) => {
      await assertNoForeignCommercialData(tx, {
        categories: ["11000000-0000-4000-8000-000000000001"],
        products: [sofaId, "11000000-0000-4000-8000-000000000003"],
        variants: ["11000000-0000-4000-8000-000000000004", variantId, "11000000-0000-4000-8000-000000000006", "11000000-0000-4000-8000-000000000007"],
        inventories: ["11000000-0000-4000-8000-000000000008", "11000000-0000-4000-8000-000000000009", "11000000-0000-4000-8000-000000000010", "11000000-0000-4000-8000-000000000011"],
      });
      const [category, product, variant] = await Promise.all([
        tx.category.findUnique({ where: { id: "11000000-0000-4000-8000-000000000001" } }),
        tx.product.findUnique({ where: { id: sofaId } }),
        tx.productVariant.findUnique({ where: { id: variantId } }),
      ]);
      if (category?.slug !== "test-salas" || product?.slug !== "test-sofa" || product.categoryId !== category.id ||
          variant?.sku !== "TEST-SOFA-B" || variant.productId !== product.id) {
        throw new Error("Expected owned TEST fixtures are missing; no records changed");
      }
    });

    async function expectCode(action: () => Promise<unknown>, code: string) {
      await assert.rejects(action, (error: unknown) => error instanceof Error && "code" in error && error.code === code);
    }

    async function childReserve() {
      return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const processChild = spawn(process.execPath, ["--import", "tsx", "tests/reserve-once.ts", variantId, "2"], {
          env: { ...process.env, DATABASE_URL: originalDatabaseUrl ?? "" }, stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        processChild.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        processChild.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        processChild.on("error", reject);
        processChild.on("close", (code) => resolve({ code, output }));
      });
    }

    try {
      const page = await listPublicProducts(productQuerySchema.parse({ category: "test-salas" }));
      const sofa = page.items.find((item) => item.slug === "test-sofa");
      assert.ok(sofa);
      assert.equal(sofa.variants.length, 2);
      assert.ok(sofa.variants.every((variant) => Number.isInteger(variant.priceCents)));

      await expectCode(
        () => createVariant({ productId: sofaId, sku: "TEST-SOFA-A", name: "Duplicate", priceCents: 1 }),
        "CONFLICT",
      );

      const available = await inventory.getAvailableUnits(variantId);
      if (available < 2) {
        await inventory.changeStock({ variantId, delta: 2 - available, reason: "TEST_RESET" });
      } else if (available > 2) {
        await inventory.changeStock({ variantId, delta: 2 - available, reason: "TEST_RESET" });
      }
      assert.equal(await inventory.getAvailableUnits(variantId), 2);
      await expectCode(
        () => inventory.reserveStock({ variantId, quantity: 3, expiresAt: new Date(Date.now() + 60000) }),
        "INSUFFICIENT_STOCK",
      );

      const reservation = await inventory.reserveStock({ variantId, quantity: 1, expiresAt: new Date(Date.now() + 60000) });
      createdIds.push(reservation.id);
      activeIds.push(reservation.id);
      assert.equal(await inventory.getAvailableUnits(variantId), 1);
      await inventory.releaseReservation(reservation.id);
      activeIds.pop();
      await expectCode(() => inventory.releaseReservation(reservation.id), "RESERVATION_FINALIZED");

      const consumed = await inventory.reserveStock({ variantId, quantity: 1, expiresAt: new Date(Date.now() + 60000) });
      createdIds.push(consumed.id);
      activeIds.push(consumed.id);
      await inventory.consumeReservation(consumed.id);
      activeIds.pop();
      await expectCode(() => inventory.consumeReservation(consumed.id), "RESERVATION_FINALIZED");
      await inventory.changeStock({ variantId, delta: 1, reason: "TEST_RESTORE" });

      const attempts = await Promise.all([childReserve(), childReserve()]);
      const winners = attempts.filter((result) => result.code === 0 && /^OK:[0-9a-f-]+/m.test(result.output));
      const losers = attempts.filter((result) => result.code !== 0 && result.output.includes("ERROR:INSUFFICIENT_STOCK"));
      assert.equal(winners.length, 1, JSON.stringify(attempts));
      assert.equal(losers.length, 1, JSON.stringify(attempts));
      const winnerId = winners[0].output.match(/OK:([0-9a-f-]+)/)?.[1];
      assert.ok(winnerId);
      createdIds.push(winnerId);
      activeIds.push(winnerId);
      await inventory.releaseReservation(winnerId);
      activeIds.pop();
      assert.equal(await inventory.getAvailableUnits(variantId), 2);
      console.log("Integration scenarios passed");
    } finally {
      for (const id of activeIds) {
        try { await inventory.releaseReservation(id); } catch { /* preserve original failure */ }
      }
      if (createdIds.length) {
        await getPrismaClient().stockReservation.deleteMany({ where: { id: { in: createdIds } } });
      }
    }
  } finally {
    await getPrismaClient().$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
