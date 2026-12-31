import { handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { readJsonBody } from "@/app/api/_lib/json-body";
import { validateCart } from "@/modules/cart/service";

export async function POST(request: Request) {
  try {
    return ok(await validateCart(await readJsonBody(request)));
  } catch (error) {
    return handleApiError(error);
  }
}
