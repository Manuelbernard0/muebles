import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { getTestDatabaseUrl } from "./test-db-guard";
import { cleanTestOrders } from "./test-orders";

async function main() {
  const connectionString = getTestDatabaseUrl();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
  try {
    const count = await db.$transaction(cleanTestOrders, { isolationLevel: "Serializable", timeout: 15000 });
    console.log(`Removed ${count} verified TEST orders`);
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  console.error("Order cleanup aborted. Check test environment, migrations and TEST ownership.");
  process.exitCode = 1;
});
