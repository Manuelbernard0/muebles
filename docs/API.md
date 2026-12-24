# API pública de catálogo

La API usa respuestas JSON con `{ "data": ..., "error": null }` en éxito y `{ "data": null, "error": { "code": "...", "message": "..." } }` en error. Las consultas exitosas responden 200. Las entradas inválidas responden 400; un slug inexistente o no público responde 404. Los errores internos responden 500 sin detalles de Prisma. El código 409 queda reservado para conflictos de unicidad en futuras rutas administrativas; actualmente no hay rutas de escritura.

Solo se publican productos con `archivedAt = null` y categorías que contengan al menos uno. El esquema no tiene un indicador de publicación para categorías. La API muestra variantes, precios y un indicador de compra calculado a partir del inventario y las reservas vigentes; este indicador puede cambiar entre la consulta y una reserva. Las imágenes devueltas son las asociadas directamente al producto. Véase [INVENTORY.md](INVENTORY.md).

## Endpoints

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/categories` | Categorías visibles, ordenadas por nombre. |
| GET | `/api/categories/[slug]` | Una categoría visible por slug. |
| GET | `/api/products` | Productos visibles con paginación, filtros y orden. |
| GET | `/api/products/[slug]` | Un producto visible por slug. |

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

`src/modules/catalog/service.ts` contiene creación y actualización de Category y Product, además de archivado idempotente de Product. Zod valida los datos; el servicio comprueba slugs y la existencia de la categoría, y captura conflictos de unicidad de Prisma. No existen endpoints POST, PATCH ni DELETE: estas funciones solo deberán invocarse después de integrar autenticación y autorización administrativa. Category no tiene campo de archivado en el esquema actual; modificar esa política requiere aprobar un cambio de esquema.
