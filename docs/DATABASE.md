# Modelo de datos

## Configuración y conexiones

Prisma ORM 7.10.1 utiliza PostgreSQL de Supabase. `prisma7.config.ts` dirige los comandos de Prisma a `DIRECT_URL`; el cliente de servidor en `src/integrations/prisma.ts` usa `DATABASE_URL` mediante `@prisma/adapter-pg`. La primera debe ser una conexión directa para migraciones; la segunda, una conexión agrupada de Supabase para Next.js y Vercel. El cliente se crea de forma diferida y se reutiliza por instancia de servidor. No se usa en Edge Runtime.

Copia `.env.example` a `.env` y completa ambas URL con los valores de tu proyecto. Nunca uses el prefijo `NEXT_PUBLIC_` ni confirmes credenciales en Git. En Vercel configura `DATABASE_URL` como variable de servidor; `DIRECT_URL` solo es necesaria en el entorno que ejecuta migraciones. La URL directa de Supabase puede requerir conectividad IPv6; si tu red no la permite, consulta la opción de pooler en modo sesión de Supabase para la CLI.

## Entidades

| Área | Entidades | Responsabilidad |
| --- | --- | --- |
| Catálogo | Category, Product, ProductVariant, ProductImage, Package | Clasificación, publicación, SKU, imágenes y embalajes físicos por variante. |
| Inventario | Inventory, StockMovement, StockReservation | Cantidad por variante, auditoría de movimientos y reservas con vencimiento. |
| Clientes | User, Customer, Address | Perfil de futura identidad Supabase Auth, cliente y direcciones editables. |
| Compra | Order, OrderItem | Estado, importes y copias históricas de artículos y dirección de entrega. |
| Operación | Payment, Shipment, WebhookEvent | Estados independientes de pago y envío; idempotencia de eventos externos. |

## Relaciones e integridad

- Category 1:N Product; Product 1:N ProductVariant. `slug` es único en Category y Product; `sku` es único en ProductVariant.
- ProductImage pertenece exactamente a Product **o** ProductVariant; la migración lo exige con un `CHECK`. Cada variante admite varios Package; las dimensiones de la variante describen el mueble y las de Package el embalaje, en milímetros y gramos.
- ProductVariant 1:0..1 Inventory. Inventory 1:N StockMovement y 1:N StockReservation. Las reservas positivas incluyen estado y `expiresAt`; su caducidad y el cálculo de disponibilidad requerirán lógica transaccional en un bloque posterior.
- User 1:0..1 Customer. `User.id` es un UUID previsto para corresponder a `auth.users.id`, sin modificar ni referenciar por clave externa el esquema administrado por Supabase. Customer puede existir sin User. Customer 1:N Address y 1:N Order.
- Order 1:N OrderItem, Payment y Shipment. OrderItem referencia ProductVariant, pero guarda nombre del producto, nombre de variante, SKU, precio unitario, cantidad y total. Order guarda la dirección de envío como copia, sin depender de Address. Así, las ediciones posteriores no cambian la lectura histórica.
- WebhookEvent tiene unicidad `(provider, externalId)` para deduplicación. Payment tiene unicidad `(provider, providerReference)` cuando existe una referencia.
- Todas las entidades tienen UUID, `createdAt` y `updatedAt`; WebhookEvent añade `receivedAt`. Las claves externas usan `RESTRICT` para evitar borrar datos relacionados. Product usa `archivedAt` en lugar de eliminación para conservar referencias históricas.
- Los importes son enteros en centavos de MXN. La migración añade restricciones para importes y existencias no negativos, cantidades y medidas positivas, movimientos distintos de cero, moneda MXN y propietario único de cada imagen. Prisma no expresa estos `CHECK` en el esquema.

## Diagrama

```mermaid
erDiagram
  Category ||--o{ Product : classifies
  Product ||--o{ ProductVariant : has
  Product ||--o{ ProductImage : has
  ProductVariant ||--o{ ProductImage : has
  ProductVariant ||--o{ Package : ships_in
  ProductVariant ||--o| Inventory : stocks
  Inventory ||--o{ StockMovement : records
  Inventory ||--o{ StockReservation : reserves
  User ||--o| Customer : identifies
  Customer ||--o{ Address : saves
  Customer ||--o{ Order : places
  Order ||--o{ OrderItem : contains
  ProductVariant ||--o{ OrderItem : referenced_by
  Order ||--o{ Payment : paid_by
  Order ||--o{ Shipment : shipped_by
```

`WebhookEvent` se mantiene independiente hasta definir qué proveedores y flujos lo consumirán.

## Migración inicial

La migración SQL inicial está en `prisma/migrations/20261223000000_init/migration.sql` y el propietario confirmó que la aplicó en Supabase. La migración `20261223010000_variant_attributes` añade `color` y `finish` opcionales a ProductVariant; está preparada pero **no se ha ejecutado**. Desde la terminal de VS Code, en la raíz del repositorio, con `DIRECT_URL` configurada:

```powershell
npm ci
Copy-Item .env.example .env
# Edita .env con las dos URL reales; no lo añadas a Git.
npx prisma validate
npx prisma migrate status
npx prisma migrate deploy
npm run db:generate
```

`migrate deploy` aplica la migración pendiente sin crear una base sombra. Confirma en Supabase que las dos columnas nuevas se hayan creado antes de probar variantes o ejecutar el seed. Véase [INVENTORY.md](INVENTORY.md) para el procedimiento del bloque 05.

## Supuestos y decisiones pendientes

- El lanzamiento usa solo MXN y no modela impuestos, descuentos ni devoluciones parciales. Cambiar estas reglas requerirá ampliar el esquema y los cálculos de pedidos.
- Cada variante representa una unidad física vendible. Se permiten varios embalajes por variante; todavía no se define cómo se asignan unidades a paquetes en un envío.
- El cliente puede ser invitado o vincularse más tarde a Supabase Auth. Aún no se define el mecanismo de sincronización de `auth.users` con User ni las políticas RLS.
- No se fija aún la política de expiración/liberación de reservas ni el método de conciliación de pagos, envíos y webhooks. Estas decisiones afectarán la lógica transaccional posterior.
