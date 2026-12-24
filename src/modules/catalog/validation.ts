import { z } from "zod";

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(5000).nullable();
const pageNumber = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().min(1).max(10000));
const pageSize = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().min(1).max(50));

export const slugSchema = slug;

export const productQuerySchema = z.strictObject({
  page: pageNumber.default(1),
  limit: pageSize.default(20),
  category: slug.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(["newest", "oldest", "name_asc", "name_desc"]).default("newest"),
});

export const createCategorySchema = z.strictObject({ name, slug });
export const updateCategorySchema = createCategorySchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "At least one field is required",
);

export const createProductSchema = z.strictObject({
  categoryId: z.uuid(),
  name,
  slug,
  description: description.optional(),
});
export const updateProductSchema = createProductSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "At least one field is required",
);

export type ProductQuery = z.infer<typeof productQuerySchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
