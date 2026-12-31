import { fail, handleApiError, ok } from "@/app/api/_lib/catalog-response";
import { readJsonBody } from "@/app/api/_lib/json-body";
import { OrderError } from "@/modules/orders/errors";
import { createOrder } from "@/modules/orders/service";

export async function POST(request: Request) {
  try {
    const { order, created } = await createOrder(await readJsonBody(request), request.headers.get("Idempotency-Key"));
    return ok(order, created ? 201 : 200);
  } catch (error) {
    if (error instanceof OrderError) {
      switch (error.code) {
        case "CART_UNAVAILABLE":
          return fail(409, error.code, "Cart is no longer available");
        case "IDEMPOTENCY_CONFLICT":
          return fail(409, error.code, "Idempotency key already used for a different request");
        case "ORDER_LIMIT":
          return fail(429, error.code, "Pending order limit reached");
      }
    }
    return handleApiError(error);
  }
}
