import { fail, handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { validateCart } from "@/modules/cart/service";

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" || new URL(request.url).search) {
    return fail(400, "INVALID_REQUEST", "Invalid request");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "INVALID_REQUEST", "Invalid request");
  }
  try {
    return ok(await validateCart(body));
  } catch (error) {
    return handleApiError(error);
  }
}
