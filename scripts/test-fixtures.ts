export const category = { id: "11000000-0000-4000-8000-000000000001", name: "[TEST] Salas", slug: "test-salas" };
export const products = [
  { id: "11000000-0000-4000-8000-000000000002", categoryId: category.id, name: "[TEST] Sofá", slug: "test-sofa" },
  { id: "11000000-0000-4000-8000-000000000003", categoryId: category.id, name: "[TEST] Mesa", slug: "test-mesa" },
];
export const variants = [
  { id: "11000000-0000-4000-8000-000000000004", productId: products[0].id, sku: "TEST-SOFA-A", name: "Azul mate", color: "Azul", finish: "Mate", priceCents: 1299900 },
  { id: "11000000-0000-4000-8000-000000000005", productId: products[0].id, sku: "TEST-SOFA-B", name: "Gris lino", color: "Gris", finish: "Lino", priceCents: 1399900 },
  { id: "11000000-0000-4000-8000-000000000006", productId: products[1].id, sku: "TEST-MESA-A", name: "Natural", color: "Natural", finish: "Barniz", priceCents: 499900 },
  { id: "11000000-0000-4000-8000-000000000007", productId: products[1].id, sku: "TEST-MESA-B", name: "Nogal", color: "Nogal", finish: "Satinado", priceCents: 549900 },
];
export const stock = [5, 2, 0, 8];
export const inventoryIds = variants.map((_, index) => `11000000-0000-4000-8000-${String(index + 8).padStart(12, "0")}`);
export const fixtureIds = {
  categories: [category.id],
  products: products.map((row) => row.id),
  variants: variants.map((row) => row.id),
  inventories: inventoryIds,
};
