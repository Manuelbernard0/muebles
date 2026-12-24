import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CatalogError } from "@/modules/catalog/errors";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ data, error: null }, { status });
}

export function fail(status: number, code: string, message: string) {
  return NextResponse.json({ data: null, error: { code, message } }, { status });
}

export function handleApiError(error: unknown) {
  if (error instanceof ZodError) return fail(400, "INVALID_REQUEST", "Invalid request");
  if (error instanceof CatalogError) {
    const status = error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" ? 409 : 400;
    return fail(status, error.code, error.message);
  }
  console.error("Catalog API internal error");
  return fail(500, "INTERNAL_ERROR", "Internal server error");
}
