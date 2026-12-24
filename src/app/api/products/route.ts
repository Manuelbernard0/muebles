import { connection } from "next/server";
import { fail, handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { listPublicProducts } from "@/modules/catalog/service";
import { productQuerySchema } from "@/modules/catalog/validation";

export async function GET(request: Request) {
  await connection();
  try {
    const params = new URL(request.url).searchParams;
    const keys = [...params.keys()];
    if (new Set(keys).size !== keys.length) {
      return fail(400, "INVALID_REQUEST", "Duplicate query parameter");
    }
    const query = productQuerySchema.parse(Object.fromEntries(params));
    return ok(await listPublicProducts(query));
  } catch (error) {
    return handleApiError(error);
  }
}
