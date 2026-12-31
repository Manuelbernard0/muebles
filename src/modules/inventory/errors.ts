export class InventoryError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "INSUFFICIENT_STOCK" | "RESERVATION_FINALIZED" | "RESERVATION_EXPIRED" | "ORDER_RESERVATION",
  ) {
    super(code);
    this.name = "InventoryError";
  }
}
