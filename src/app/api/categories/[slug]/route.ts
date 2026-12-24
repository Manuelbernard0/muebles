import { connection } from "next/server";
import { handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { getPublicCategory } from "@/modules/catalog/service";

export async function GET(_request: Request, context: RouteContext<"/api/categories/[slug]">) {
  await connection();
  try {
    const { slug } = await context.params;
    return ok(await getPublicCategory(slug));
  } catch (error) {
    return handleApiError(error);
  }
}
