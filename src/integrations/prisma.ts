import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";

const prismaGlobal = globalThis as unknown as { prisma?: PrismaClient };

export function getPrismaClient(): PrismaClient {
  if (prismaGlobal.prisma) return prismaGlobal.prisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const adapter = new PrismaPg({ connectionString, max: 1 });
  const client = new PrismaClient({ adapter });
  prismaGlobal.prisma = client;
  return client;
}

function isWriteConflict(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2034" ||
      (error.code === "P2010" && (error.meta?.code === "40001" || error.meta?.code === "40P01"));
  }
  // At COMMIT, adapter-pg can surface the conflict directly instead of Prisma's P2034.
  const cause = error instanceof Error ? error.cause : null;
  return cause !== null && typeof cause === "object" && "kind" in cause && cause.kind === "TransactionWriteConflict";
}

export async function withSerializable<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const prisma = getPrismaClient();
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      });
    } catch (error) {
      if (attempt === 2 || !isWriteConflict(error)) throw error;
    }
  }
}
