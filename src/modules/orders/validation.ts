import { z } from "zod";
import { cartItemsSchema } from "@/modules/cart/validation";

const text = z.string().trim().min(1).regex(/^[^\u0000-\u001f\u007f]+$/);
const phone = text.regex(/^\+?[\d ()-]+$/).refine((value) => /\d/.test(value)).optional();

const buyer = z.strictObject({
  fullName: text,
  email: z.string().trim().toLowerCase().pipe(z.email()),
  phone,
});

const shippingAddress = z.strictObject({
  recipient: text,
  line1: text,
  line2: text.optional(),
  city: text,
  state: text,
  postalCode: text,
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default("MX"),
  phone,
}).refine((address) => address.country !== "MX" || /^\d{5}$/.test(address.postalCode));

export const createOrderSchema = z.strictObject({
  buyer,
  shippingAddress,
  items: cartItemsSchema,
});

export const orderIdSchema = z.uuid().toLowerCase();
export const idempotencyKeySchema = z.uuidv4().toLowerCase();
