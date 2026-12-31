# Pedidos de invitados

## Migración manual

En la terminal de VS Code, desde la raíz de `muebles`, revisa que `DIRECT_URL` y `DATABASE_URL` correspondan al proyecto de pruebas actual. No es necesario volver a crear los datos del bloque 05.

```powershell
git pull --ff-only origin main
npx prisma migrate status
```

La única migración pendiente esperada es `20261231000000_guest_orders`. Antes de aplicarla comprueba en el editor SQL de Supabase que `SELECT count(*) FROM "Order";` devuelve cero. La migración añade campos obligatorios y presupone que aún no hay pedidos. Si aparecen pedidos anteriores, detente para revisar sus datos históricos antes de migrar. Con el estado esperado, ejecuta manualmente lo siguiente.

```powershell
npx prisma migrate deploy
npm run db:generate
npm run dev
```

`migrate deploy` aplica todas las migraciones pendientes. No ejecutes el seed ni la limpieza del catálogo. Usa los [ejemplos de Apidog](API.md#post-apiorders).

## Creación y consulta interna

- `createOrder(input, key)` valida la solicitud con Zod y agrupa las variantes como el carrito. Usa una transacción `Serializable` para leer el catálogo y la disponibilidad, crear un Customer invitado, su Address, Order y OrderItem y reservar por línea. Inventario bloquea las filas en orden de UUID y vuelve a comprobar las reservas vigentes. Cualquier fallo revierte la operación completa. Los conflictos de escritura se reintentan hasta tres intentos en total.
- Cada pedido nuevo tiene su propio invitado sin cuenta. Nunca se recupera ni se modifica el perfil de otro comprador a partir de su correo. `getOrder(id)` es interno y lee la copia de comprador y envío de Order y las líneas históricas con su reserva. No consulta los precios actuales para reconstruir el pasado.
- El subtotal de productos se calcula en centavos de MXN a partir del catálogo. La columna PostgreSQL `INTEGER` admite hasta 2147483647 centavos. Un subtotal mayor se rechaza con HTTP 400. El envío y el total son nulos hasta cotizar. No se crean pagos, envíos ni movimientos físicos.
- La clave de idempotencia es única. Se compara la huella SHA-256 del cuerpo normalizado, incluidas las cantidades agrupadas y ordenadas. La misma solicitud devuelve el pedido original con su estado actual. Otra solicitud con esa clave produce 409. La clave no permite consultar información personal.
- Un índice único parcial de PostgreSQL limita cada correo normalizado a un pedido `PENDING`. Si el anterior ya venció, la transacción lo cierra antes de aceptar uno nuevo. Un segundo pedido vigente con otra clave produce 429. Este control no verifica la identidad del invitado y no evita que se usen correos diferentes.

## Cancelación y vencimiento

| Operación interna | Pedido | Reservas |
| --- | --- | --- |
| Crear | `PENDING` | Una `ACTIVE` por línea con el mismo vencimiento a 15 minutos |
| `cancelOrder(id)` antes del vencimiento | `CANCELLED` | `RELEASED` |
| `expirePendingOrders()` o cancelar después del vencimiento | `CANCELLED` | `EXPIRED` |

La disponibilidad deja de contar una reserva en cuanto vence. El cambio persistido de estado se realiza al invocar la operación interna, reintentar el pedido vencido o aceptar otro del mismo correo. No hay tarea programada. Una segunda cancelación devuelve `false`. El cierre del pedido y de todas sus reservas es atómico. Las funciones individuales de consumo y liberación del inventario rechazan reservas vinculadas a pedidos. No se habilitan transiciones a `CONFIRMED` ni `FULFILLED`.

## Verificar reservas

En Supabase, ejecuta esta consulta de lectura después de crear el pedido de Apidog, tras reintentarlo y tras vencer y repetirlo. Se filtra por las claves de prueba. Comprueba que el identificador corresponde al de la respuesta.

```sql
SELECT o.id, o.status AS order_status, o."expiresAt", o."subtotalCents",
       l."variantId", l.sku, l."unitCents", l.quantity, l."totalCents",
       r.id AS reservation_id, r.status AS reservation_status, r.quantity AS reserved,
       r."expiresAt" AS reservation_expiry, i.quantity AS physical,
       (SELECT count(*) FROM "StockMovement" m WHERE m."inventoryId" = i.id) AS movements
FROM "Order" o
JOIN "OrderItem" l ON l."orderId" = o.id
LEFT JOIN "StockReservation" r ON r."orderItemId" = l.id
LEFT JOIN "Inventory" i ON i.id = r."inventoryId" AND i."variantId" = l."variantId"
WHERE o."idempotencyKey" IN (
  '71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002',
  '71000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000004'
)
ORDER BY o.id, l.sku;
```

El ejemplo principal debe producir dos líneas, una unidad de `TEST-SOFA-A` y dos de `TEST-MESA-B`. Los UUID de las reservas deben permanecer iguales al reintentar. La cantidad física original (5 y 8) y los recuentos de movimientos de la [consulta previa del carrito](API.md#comprobar-que-no-se-modifica-el-inventario) permanecen iguales. El carrito que solicite cinco sofás Azul mate debe indicar `INSUFFICIENT_STOCK` durante la reserva y volver a admitir cinco tras el vencimiento si no hay otras reservas.

## Compras concurrentes

Para probar dos conexiones PostgreSQL independientes, usa dos procesos locales. Detén `npm run dev`, ejecuta `npm run build` una vez y, con la misma base de pruebas, inicia cada comando en una terminal distinta.

```powershell
npm run start -- --hostname 127.0.0.1 --port 3000
npm run start -- --hostname 127.0.0.1 --port 3001
```

Verifica con el carrito que hay dos unidades libres de Gris lino y que tres dan `INSUFFICIENT_STOCK`. Duplica en Apidog el POST principal con `Content-Type: application/json`. Sustituye `items` en ambas solicitudes por este arreglo y cambia únicamente el correo, la clave y el puerto como se indica.

```json
[{"variantId":"11000000-0000-4000-8000-000000000005","quantity":2}]
```

| URL de POST | `buyer.email` | `Idempotency-Key` |
| --- | --- | --- |
| `http://localhost:3000/api/orders` | `test-order-2@example.com` | `71000000-0000-4000-8000-000000000002` |
| `http://localhost:3001/api/orders` | `test-order-3@example.com` | `71000000-0000-4000-8000-000000000003` |

Envía ambas en paralelo. Se espera un 201 con subtotal 2799800, un 409 `CART_UNAVAILABLE` y una sola reserva de dos unidades. Para probar idempotencia concurrente en una ejecución independiente, limpia primero los pedidos de prueba y envía la solicitud 2 idéntica a los dos puertos. Se espera un 201 y un 200 con el mismo UUID. Comprueba siempre el resultado con la consulta de reservas.

## Limpieza de pedidos TEST

Detén los servidores después de las pruebas. En una terminal de desarrollo, sustituye la referencia del proyecto y deja `MUEBLES_TEST_DATABASE_URL` sin definir. El comando es manual.

```powershell
$env:MUEBLES_TEST_USE_CURRENT_DB = "YES"
$env:MUEBLES_TEST_DATA_CONFIRM = "TEST_ONLY:REFERENCIA_DEL_PROYECTO_MUEBLES"
try {
  npm run db:clean:test:orders
} finally {
  Remove-Item Env:MUEBLES_TEST_USE_CURRENT_DB
  Remove-Item Env:MUEBLES_TEST_DATA_CONFIRM
}
```

El comando rechaza producción y reutiliza el control de proyecto del bloque 05. Solo reconoce las cuatro claves indicadas con los datos TEST exactos. La clave terminada en 4 usa el mismo cuerpo que la 1. Comprueba el invitado, la dirección, los importes, las variantes del seed, las reservas y la ausencia de pagos, envíos y otros pedidos asociados al invitado. Elimina únicamente las reservas, líneas, pedidos, direcciones e invitados verificados en una transacción. Antes de confirmar, el control del bloque 05 revierte todo si queda información comercial ajena.

Vuelve a ejecutar la consulta de reservas. Debe devolver cero filas y el catálogo debe conservar el seed. Una segunda limpieza debe indicar cero pedidos eliminados. Si se rechaza la operación, revisa las relaciones y los identificadores sin ampliar los filtros. **No uses `db:clean:test` para limpiar pedidos**, ya que su finalidad es eliminar el catálogo ficticio y se bloquea mientras haya pedidos o reservas.

## Pruebas locales

`npm run test:unit` prueba las validaciones anteriores. `npm run test:orders` usa Prisma y PGlite en memoria, disponibles con las versiones de desarrollo del archivo de bloqueo. Aplica el SQL de las migraciones solo en memoria y carga los valores de las variantes TEST sin ejecutar el script del seed. Cubre la ruta, las reservas, la cancelación, el vencimiento, los cambios históricos, fallos transaccionales y la limpieza. PGlite serializa las consultas en una sola conexión. La prueba de dos conexiones descrita arriba queda para tu entorno.
