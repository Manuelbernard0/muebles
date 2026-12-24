import { connection } from "next/server";
import { handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { listPublicCategories } from "@/modules/catalog/service";

export async function GET() {
  await connection();
  try {
    return ok(await listPublicCategories());
  } catch (error) {
    return handleApiError(error);
  }
}
