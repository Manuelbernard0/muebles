export class CatalogError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "CONFLICT" | "INVALID_RELATION",
    message: string,
  ) {
    super(message);
    this.name = "CatalogError";
  }
}
