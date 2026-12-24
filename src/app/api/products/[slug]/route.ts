import { connection } from "next/server";
import { handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { getPublicProduct } from "@/modules/catalog/service";

export async function GET(_request: Request, context: RouteContext<"/api/products/[slug]">) {
  await connection();
  try {
    const { slug } = await context.params;
    return ok(await getPublicProduct(slug));
  } catch (error) {
    return handleApiError(error);
  }
}
