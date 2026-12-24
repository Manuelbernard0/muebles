export class InventoryError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "INSUFFICIENT_STOCK" | "RESERVATION_FINALIZED" | "RESERVATION_EXPIRED",
  ) {
    super(code);
    this.name = "InventoryError";
  }
}
