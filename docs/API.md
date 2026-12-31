# API pública de catálogo y carrito

La API usa respuestas JSON con `{ "data": ..., "error": null }` en éxito y `{ "data": null, "error": { "code": "...", "message": "..." } }` en error. Las consultas exitosas responden 200. Las entradas inválidas responden 400; un slug inexistente o no público responde 404. Los errores internos responden 500 sin detalles de Prisma. El código 409 queda reservado para conflictos de unicidad en futuras rutas administrativas; actualmente no hay rutas de escritura.

Solo se publican productos con `archivedAt = null` y categorías que contengan al menos uno. El esquema no tiene un indicador de publicación para categorías. La API muestra variantes, precios y un indicador de compra calculado a partir del inventario y las reservas vigentes; este indicador puede cambiar entre la consulta y una reserva. Las imágenes devueltas son las asociadas directamente al producto. Véase [INVENTORY.md](INVENTORY.md).

## Endpoints

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/categories` | Categorías visibles, ordenadas por nombre. |
| GET | `/api/categories/[slug]` | Una categoría visible por slug. |
| GET | `/api/products` | Productos visibles con paginación, filtros y orden. |
| GET | `/api/products/[slug]` | Un producto visible por slug. |
| POST | `/api/cart/validate` | Valida y calcula un carrito sin guardar cambios. |

Los slugs aceptan minúsculas ASCII, dígitos y guiones entre segmentos, hasta 120 caracteres. Los parámetros desconocidos o duplicados producen 400 en `/api/products`.

### GET /api/products

| Parámetro | Descripción | Valor predeterminado |
| --- | --- | --- |
| `page` | Entero de 1 a 10000. | 1 |
| `limit` | Entero de 1 a 50. | 20 |
| `category` | Slug de categoría. | Sin filtro |
| `q` | Nombre que contiene el texto, sin distinguir mayúsculas, de 1 a 100 caracteres. | Sin filtro |
| `sort` | `newest`, `oldest`, `name_asc` o `name_desc`. | `newest` |

Ejemplo de respuesta 200 para `GET /api/products?page=1&limit=2&category=salas&q=sofa&sort=name_asc` (datos ficticios):

```json
{
  "data": {
    "items": [
      {
        "name": "Sofá Nube",
        "slug": "sofa-nube",
        "description": "Sofá de tres plazas",
        "category": { "name": "Salas", "slug": "salas" },
        "images": [{ "url": "https://example.com/sofa-nube.jpg", "altText": "Sofá Nube" }],
        "variants": [{ "id": "11000000-0000-4000-8000-000000000004", "name": "Azul mate", "color": "Azul", "finish": "Mate", "priceCents": 1299900, "canPurchase": true }]
      }
    ],
    "page": 1,
    "limit": 2,
    "total": 1,
    "totalPages": 1
  },
  "error": null
}
```

Ejemplo de `GET /api/categories`:

```json
{ "data": [{ "name": "Salas", "slug": "salas" }], "error": null }
```

`GET /api/categories/salas` devuelve `{ "data": { "name": "Salas", "slug": "salas" }, "error": null }`. `GET /api/products/sofa-nube` devuelve el objeto de producto del ejemplo anterior.

Ejemplo de 404:

```json
{ "data": null, "error": { "code": "NOT_FOUND", "message": "Product not found" } }
```

Ejemplo de 400:

```json
{ "data": null, "error": { "code": "INVALID_REQUEST", "message": "Invalid request" } }
```

## Solicitudes en Postman

Crea una petición de método GET para cada URL, sin cuerpo ni credenciales administrativas:

```text
http://localhost:3000/api/categories
http://localhost:3000/api/categories/salas
http://localhost:3000/api/products?page=1&limit=10&category=salas&q=sofa&sort=name_asc
http://localhost:3000/api/products/sofa-nube
http://localhost:3000/api/products?page=0
```

Los slugs son ficticios: los resultados reales dependen de tus datos. La última solicitud sirve para comprobar el 400. Ejecuta `npm run dev` con `DATABASE_URL` configurada antes de probar. Estas solicitudes no modifican la base.

## Operaciones internas

`src/modules/catalog/service.ts` contiene creación y actualización de Category y Product, además de archivado idempotente de Product. Zod valida los datos; el servicio comprueba slugs y la existencia de la categoría, y captura conflictos de unicidad de Prisma. No existen rutas públicas para modificar el catálogo. Estas funciones solo deberán invocarse después de integrar autenticación y autorización administrativa. Category no tiene campo de archivado en el esquema actual; modificar esa política requiere aprobar un cambio de esquema.

## POST /api/cart/validate

El carrito es público y admite invitados. El cliente envía el carrito completo en cada consulta. El servidor consulta precios y existencias actuales sin guardar el carrito, crear pedidos ni reservar unidades. La disponibilidad puede cambiar después de la respuesta.

### Preparación en Apidog

1. Con el seed del bloque 05 ya presente y `DATABASE_URL` configurada, ejecuta `npm run dev`. No necesitas repetir el seed ni ejecutar la limpieza.
2. Envía `GET http://localhost:3000/api/products?category=test-salas` sin cuerpo. Busca el `slug` en `data.items[]` y copia el campo `id` de la variante en `variants[]`. Verifica el nombre y el precio, ya que el orden del listado puede variar.
3. Crea una solicitud `POST http://localhost:3000/api/cart/validate` sin parámetros ni autenticación. Usa **Body → JSON** con el encabezado `Content-Type: application/json`.

| Producto | Variante | UUID de la variante | Precio en centavos de MXN |
| --- | --- | --- | ---: |
| test-sofa | Azul mate | `11000000-0000-4000-8000-000000000004` | 1299900 |
| test-sofa | Gris lino | `11000000-0000-4000-8000-000000000005` | 1399900 |
| test-mesa | Natural | `11000000-0000-4000-8000-000000000006` | 499900 |
| test-mesa | Nogal | `11000000-0000-4000-8000-000000000007` | 549900 |

### Contrato

Solo se admite un objeto con `items`, un arreglo no vacío de objetos con `variantId` (UUID) y `quantity` (número entero positivo). El servidor normaliza los UUID a minúsculas y suma las cantidades repetidas antes de comprobar el stock. Devuelve una línea por UUID en el orden de su primera aparición.

```json
{
  "items": [
    { "variantId": "11000000-0000-4000-8000-000000000004", "quantity": 1 }
  ]
}
```

Respuesta HTTP 200 esperada con los datos iniciales del seed

```json
{
  "data": {
    "items": [
      {
        "variantId": "11000000-0000-4000-8000-000000000004",
        "product": { "name": "[TEST] Sofá", "slug": "test-sofa" },
        "variantName": "Azul mate",
        "color": "Azul",
        "finish": "Mate",
        "quantity": 1,
        "unitPriceCents": 1299900,
        "subtotalCents": 1299900,
        "canPurchase": true,
        "issue": null
      }
    ],
    "subtotalCents": 1299900,
    "canCheckout": true
  },
  "error": null
}
```

Todos los importes están en centavos de MXN. El subtotal de línea indica el precio actual multiplicado por la cantidad total solicitada. **El subtotal general solo suma líneas que se pueden surtir completas.** Si alguna línea tiene una incidencia, esa línea lleva `canPurchase: false` y el carrito devuelve `canCheckout: false`. El resultado de la validación sigue siendo HTTP 200.

| `issue` | Significado |
| --- | --- |
| `null` | Se puede comprar la cantidad solicitada. |
| `OUT_OF_STOCK` | No quedan unidades libres después de descontar reservas activas sin vencer, o falta el registro de inventario. |
| `INSUFFICIENT_STOCK` | Quedan unidades libres pero no alcanzan para toda la línea. |
| `VARIANT_NOT_FOUND` | La variante no existe o su producto está archivado. Los campos `product`, `variantName`, `color`, `finish`, `unitPriceCents` y `subtotalCents` de la línea son `null`. |

HTTP 400 cubre JSON mal formado, cuerpo o encabezado incorrectos, parámetros de consulta, campos adicionales y cantidades o cálculos que exceden el rango de enteros seguros de JavaScript. También se comprueban la suma de duplicados y el subtotal general.

```json
{ "data": null, "error": { "code": "INVALID_REQUEST", "message": "Invalid request" } }
```

Ante un fallo interno se devuelve HTTP 500 sin detalles de la base de datos.

```json
{ "data": null, "error": { "code": "INTERNAL_ERROR", "message": "Internal server error" } }
```

### Casos para Apidog

Copia cada cuerpo en la misma solicitud POST. Estos resultados presuponen el seed inicial sin otras reservas ni cambios de existencias.

| Escenario | Body JSON | HTTP | Resultado esperado |
| --- | --- | --- | --- |
| Un producto | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":1}]}` | 200 | 1299900, `canCheckout: true`. |
| Sofá y mesa | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":2},{"variantId":"11000000-0000-4000-8000-000000000007","quantity":1}]}` | 200 | 2599800 + 549900 = 3149700, `canCheckout: true`. |
| Repetida | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000005","quantity":1},{"variantId":"11000000-0000-4000-8000-000000000005","quantity":1}]}` | 200 | Una línea con `quantity: 2`, subtotal 2799800, `canCheckout: true`. |
| Repetida sin stock suficiente | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000005","quantity":2},{"variantId":"11000000-0000-4000-8000-000000000005","quantity":1}]}` | 200 | Una línea con `quantity: 3`, `INSUFFICIENT_STOCK`, subtotal general 0. |
| Agotada | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000006","quantity":1}]}` | 200 | `OUT_OF_STOCK`, subtotal de línea 499900, general 0. |
| Stock insuficiente y otra línea válida | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":6},{"variantId":"11000000-0000-4000-8000-000000000007","quantity":1}]}` | 200 | `INSUFFICIENT_STOCK` en la primera línea, subtotal de línea 7799400, general 549900. |
| Cantidad inválida | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":0}]}` | 400 | `INVALID_REQUEST`. También con -1 o 1.5. |
| Variante inexistente | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000099","quantity":1}]}` | 200 | `VARIANT_NOT_FOUND`, subtotal de línea `null`, general 0. |
| Carrito vacío | `{"items":[]}` | 400 | `INVALID_REQUEST`. |
| Precio manipulado | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":1,"priceCents":1}]}` | 400 | `INVALID_REQUEST`. |
| UUID inválido | `{"items":[{"variantId":"abc","quantity":1}]}` | 400 | `INVALID_REQUEST`. |
| Desbordamiento de la línea | `{"items":[{"variantId":"11000000-0000-4000-8000-000000000004","quantity":9007199254740991}]}` | 400 | `INVALID_REQUEST`. |

### Comprobar que no se modifica el inventario

Sin otras operaciones de inventario en curso, ejecuta esta consulta de solo lectura en tu entorno antes y después de repetir el POST del sofá Azul mate. Compara las filas, incluidas las fechas y los recuentos. Deben coincidir. Repite también el GET del catálogo y verifica que `canPurchase` se mantiene. El GET por sí solo no permite detectar un cambio de una unidad.

```sql
SELECT i."variantId", i.quantity, i."updatedAt",
       (SELECT count(*) FROM "StockMovement" m WHERE m."inventoryId" = i.id) AS movements,
       (SELECT count(*) FROM "StockReservation" r WHERE r."inventoryId" = i.id) AS reservations,
       (SELECT max(r."updatedAt") FROM "StockReservation" r WHERE r."inventoryId" = i.id) AS last_reservation_update
FROM "Inventory" i
WHERE i."variantId" IN (
  '11000000-0000-4000-8000-000000000004', '11000000-0000-4000-8000-000000000005',
  '11000000-0000-4000-8000-000000000006', '11000000-0000-4000-8000-000000000007'
)
ORDER BY i."variantId";
```

Las pruebas locales de `npm run test:unit` usan un sustituto de Prisma en memoria para el carrito. No requieren Supabase.
