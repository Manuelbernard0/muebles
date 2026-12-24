import assert from "node:assert/strict";
import { createVariantSchema } from "../src/modules/catalog/variant-validation";
import { reservationSchema, stockChangeSchema } from "../src/modules/inventory/validation";
import { getTestDatabaseUrl } from "../scripts/test-db-guard";

const variant = createVariantSchema.parse({
  productId: "11000000-0000-4000-8000-000000000002",
  sku: "test-sofa-a",
  name: "Azul mate",
  color: "Azul",
  finish: "Mate",
  priceCents: 1299900,
});
assert.equal(variant.sku, "TEST-SOFA-A");
assert.equal(variant.color, "Azul");
assert.equal(createVariantSchema.safeParse({ ...variant, priceCents: -1 }).success, false);
assert.equal(createVariantSchema.safeParse({ ...variant, lengthMm: 0 }).success, false);
assert.equal(stockChangeSchema.safeParse({ variantId: variant.productId, delta: 0, reason: "TEST" }).success, false);
assert.equal(reservationSchema.safeParse({ variantId: variant.productId, quantity: 0, expiresAt: new Date() }).success, false);
const originalTestUrl = process.env.MUEBLES_TEST_DATABASE_URL;
const originalAppUrl = process.env.DATABASE_URL;
const originalConfirm = process.env.MUEBLES_TEST_DATA_CONFIRM;
try {
  process.env.MUEBLES_TEST_DATABASE_URL = "postgresql://postgres.testref:fake@pooler.supabase.com:6543/postgres";
  process.env.DATABASE_URL = "postgresql://postgres.prodref:fake@pooler.supabase.com:6543/postgres";
  process.env.MUEBLES_TEST_DATA_CONFIRM = "TEST_ONLY:testref";
  assert.equal(getTestDatabaseUrl(), process.env.MUEBLES_TEST_DATABASE_URL);
  process.env.DATABASE_URL = "postgresql://postgres.testref:fake@pooler.supabase.com:6543/postgres";
  assert.throws(getTestDatabaseUrl);
} finally {
  if (originalTestUrl === undefined) delete process.env.MUEBLES_TEST_DATABASE_URL;
  else process.env.MUEBLES_TEST_DATABASE_URL = originalTestUrl;
  if (originalAppUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalAppUrl;
  if (originalConfirm === undefined) delete process.env.MUEBLES_TEST_DATA_CONFIRM;
  else process.env.MUEBLES_TEST_DATA_CONFIRM = originalConfirm;
}
console.log("Local validation checks passed");
