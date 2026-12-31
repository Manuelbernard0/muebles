export class OrderError extends Error {
  constructor(public readonly code:
    | "CART_UNAVAILABLE"
    | "IDEMPOTENCY_CONFLICT"
    | "ORDER_LIMIT"
    | "ORDER_NOT_FOUND"
    | "INVALID_TRANSITION"
  ) {
    super(code);
    this.name = "OrderError";
  }
}
