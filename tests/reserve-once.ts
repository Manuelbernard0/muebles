import { getTestDatabaseUrl } from "../scripts/test-db-guard";

async function main() {
  process.env.DATABASE_URL = getTestDatabaseUrl();
  const { reserveStock } = await import("../src/modules/inventory/service");
  const { getPrismaClient } = await import("../src/integrations/prisma");
  try {
    const reservation = await reserveStock({
      variantId: process.argv[2],
      quantity: Number(process.argv[3]),
      expiresAt: new Date(Date.now() + 60000),
    });
    console.log(`OK:${reservation.id}`);
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      console.log(`ERROR:${String(error.code)}`);
    } else {
      console.log("ERROR:UNEXPECTED");
    }
    process.exitCode = 1;
  } finally {
    await getPrismaClient().$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
