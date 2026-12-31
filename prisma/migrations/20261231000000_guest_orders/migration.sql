BEGIN;

-- The previous blocks never created orders. Do not invent historical snapshots.
ALTER TABLE "Order"
  ADD COLUMN "idempotencyKey" UUID NOT NULL,
  ADD COLUMN "requestHash" TEXT NOT NULL,
  ADD COLUMN "buyerFullName" TEXT NOT NULL,
  ADD COLUMN "buyerEmail" TEXT NOT NULL,
  ADD COLUMN "buyerPhone" TEXT,
  ADD COLUMN "expiresAt" TIMESTAMP(3) NOT NULL,
  ALTER COLUMN "shippingCents" DROP NOT NULL,
  ALTER COLUMN "totalCents" DROP NOT NULL;

CREATE UNIQUE INDEX "Order_idempotencyKey_key" ON "Order" ("idempotencyKey");
CREATE INDEX "Order_status_expiresAt_idx" ON "Order" ("status", "expiresAt");
-- Expire an old pending order in the same transaction before accepting a new one.
CREATE UNIQUE INDEX "Order_pending_buyer_key" ON "Order" ("buyerEmail") WHERE "status" = 'PENDING';

ALTER TABLE "OrderItem" ADD COLUMN "color" TEXT, ADD COLUMN "finish" TEXT;
ALTER TABLE "StockReservation" ADD COLUMN "orderItemId" UUID;
CREATE UNIQUE INDEX "StockReservation_orderItemId_key" ON "StockReservation" ("orderItemId");
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
