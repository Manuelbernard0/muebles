import { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/integrations/prisma";
import { getAvailabilityForVariants } from "@/modules/inventory/service";
import { CatalogError } from "./errors";
import {
  createCategorySchema,
  createProductSchema,
  slugSchema,
  updateCategorySchema,
  updateProductSchema,
  type ProductQuery,
} from "./validation";

const categorySelect = { name: true, slug: true } satisfies Prisma.CategorySelect;
export const productSummarySelect = { name: true, slug: true } satisfies Prisma.ProductSelect;
export const publicVariantSelect = {
  id: true, name: true, color: true, finish: true, priceCents: true,
} satisfies Prisma.ProductVariantSelect;

const productSelect = {
  ...productSummarySelect,
  description: true,
  category: { select: categorySelect },
  images: {
    where: { variantId: null },
    orderBy: { position: "asc" },
    select: { url: true, altText: true },
  },
  variants: {
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: publicVariantSelect,
  },
} satisfies Prisma.ProductSelect;

type PublicProduct = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

async function withPublicAvailability(products: PublicProduct[]) {
  const ids = products.flatMap((product) => product.variants.map((variant) => variant.id));
  const availability = await getAvailabilityForVariants(ids);
  return products.map((product) => ({
    ...product,
    variants: product.variants.map((variant) => ({
      ...variant,
      canPurchase: (availability.get(variant.id) ?? 0) > 0,
    })),
  }));
}

function writeFailure(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") throw new CatalogError("CONFLICT", "Slug already exists");
    if (error.code === "P2003") throw new CatalogError("INVALID_RELATION", "Category does not exist");
    if (error.code === "P2025") throw new CatalogError("NOT_FOUND", "Resource not found");
  }
  throw error;
}

async function requireCategory(id: string) {
  const category = await getPrismaClient().category.findUnique({ where: { id }, select: { id: true } });
  if (!category) throw new CatalogError("INVALID_RELATION", "Category does not exist");
}

export async function requireActiveProduct(id: string) {
  const product = await getPrismaClient().product.findFirst({
    where: { id, archivedAt: null }, select: { id: true },
  });
  if (!product) throw new CatalogError("INVALID_RELATION", "Product does not exist or is archived");
}

export async function listPublicCategories() {
  return getPrismaClient().category.findMany({
    where: { products: { some: { archivedAt: null } } },
    select: categorySelect,
    orderBy: [{ name: "asc" }, { slug: "asc" }],
  });
}

export async function getPublicCategory(input: string) {
  const slug = slugSchema.parse(input);
  const category = await getPrismaClient().category.findFirst({
    where: { slug, products: { some: { archivedAt: null } } },
    select: categorySelect,
  });
  if (!category) throw new CatalogError("NOT_FOUND", "Category not found");
  return category;
}

export async function listPublicProducts(query: ProductQuery) {
  const where: Prisma.ProductWhereInput = {
    archivedAt: null,
    ...(query.category ? { category: { slug: query.category } } : {}),
    ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
  };
  const orderBy: Prisma.ProductOrderByWithRelationInput[] =
    query.sort === "oldest" ? [{ createdAt: "asc" }, { id: "asc" }] :
    query.sort === "name_asc" ? [{ name: "asc" }, { id: "asc" }] :
    query.sort === "name_desc" ? [{ name: "desc" }, { id: "desc" }] :
    [{ createdAt: "desc" }, { id: "desc" }];
  const prisma = getPrismaClient();
  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      select: productSelect,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.product.count({ where }),
  ]);
  return { items: await withPublicAvailability(items), page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) };
}

export async function getPublicProduct(input: string) {
  const slug = slugSchema.parse(input);
  const product = await getPrismaClient().product.findFirst({
    where: { slug, archivedAt: null },
    select: productSelect,
  });
  if (!product) throw new CatalogError("NOT_FOUND", "Product not found");
  return (await withPublicAvailability([product]))[0];
}

// Internal write operations. No HTTP route exposes them until administrative auth exists.
export async function createCategory(input: unknown) {
  const data = createCategorySchema.parse(input);
  const prisma = getPrismaClient();
  if (await prisma.category.findUnique({ where: { slug: data.slug }, select: { id: true } })) {
    throw new CatalogError("CONFLICT", "Slug already exists");
  }
  try {
    return await prisma.category.create({ data });
  } catch (error) {
    writeFailure(error);
  }
}

export async function updateCategory(id: string, input: unknown) {
  const data = updateCategorySchema.parse(input);
  const prisma = getPrismaClient();
  if (!await prisma.category.findUnique({ where: { id }, select: { id: true } })) {
    throw new CatalogError("NOT_FOUND", "Category not found");
  }
  if (data.slug) {
    const duplicate = await prisma.category.findUnique({ where: { slug: data.slug }, select: { id: true } });
    if (duplicate && duplicate.id !== id) throw new CatalogError("CONFLICT", "Slug already exists");
  }
  try {
    return await prisma.category.update({ where: { id }, data });
  } catch (error) {
    writeFailure(error);
  }
}

export async function createProduct(input: unknown) {
  const data = createProductSchema.parse(input);
  await requireCategory(data.categoryId);
  const prisma = getPrismaClient();
  if (await prisma.product.findUnique({ where: { slug: data.slug }, select: { id: true } })) {
    throw new CatalogError("CONFLICT", "Slug already exists");
  }
  try {
    return await prisma.product.create({ data });
  } catch (error) {
    writeFailure(error);
  }
}

export async function updateProduct(id: string, input: unknown) {
  const data = updateProductSchema.parse(input);
  const prisma = getPrismaClient();
  if (!await prisma.product.findUnique({ where: { id }, select: { id: true } })) {
    throw new CatalogError("NOT_FOUND", "Product not found");
  }
  if (data.categoryId) await requireCategory(data.categoryId);
  if (data.slug) {
    const duplicate = await prisma.product.findUnique({ where: { slug: data.slug }, select: { id: true } });
    if (duplicate && duplicate.id !== id) throw new CatalogError("CONFLICT", "Slug already exists");
  }
  try {
    return await prisma.product.update({ where: { id }, data });
  } catch (error) {
    writeFailure(error);
  }
}

export async function archiveProduct(id: string) {
  const prisma = getPrismaClient();
  const result = await prisma.product.updateMany({
    where: { id, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  if (result.count === 0) {
    const exists = await prisma.product.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new CatalogError("NOT_FOUND", "Product not found");
  }
}
