# Variantes e inventario

## Compatibilidad con pedidos

`ProductVariant` incorpora `color` y `finish` opcionales. Desde el bloque 07, aplica la [migración de pedidos](ORDERS.md#migración-manual) antes de ejecutar los servicios. Las reservas con `orderItemId` se cierran junto con el pedido. Las operaciones individuales y `releaseExpiredReservations` quedan para reservas independientes.

## Servicios internos

`src/modules/catalog/variant-service.ts` crea variantes asociadas a un producto no archivado, consulta una variante o las variantes de un producto y actualiza SKU, nombre, color, acabado, precio y dimensiones. El SKU se normaliza a mayúsculas y su unicidad se comprueba antes de escribir y mediante el índice único. Cada variante nueva recibe un registro Inventory con cero unidades. La asociación con Product no cambia después de crearla. No hay rutas administrativas.

`src/modules/inventory/service.ts` ofrece consulta de unidades disponibles, historial de movimientos, entradas y salidas, creación, consumo y liberación de reservas. `releaseExpiredReservations` permite liberar las vencidas explícitamente; no hay tarea programada. `Inventory.quantity` representa unidades físicas. La disponibilidad es esa cantidad menos la suma de reservas `ACTIVE` cuya fecha de vencimiento aún no pasó. Reservar no descuenta `Inventory.quantity`; consumir una reserva sí lo descuenta y registra un movimiento negativo. Liberar cambia el estado sin tocar la cantidad física.

Las escrituras de stock y reservas usan transacciones `Serializable`, bloqueo de la fila Inventory por variante y reintento limitado ante conflicto de serialización. Una reserva solo pasa de `ACTIVE` a `RELEASED`, `EXPIRED` o `CONSUMED` una vez. Una salida manual no puede reducir el stock por debajo de las reservas vigentes. El `CHECK` existente impide cantidades físicas negativas. La disponibilidad pública es informativa: se recalcula al reservar.

## API pública y Apidog

Se mantienen los cuatro GET existentes. `GET /api/products` y `GET /api/products/[slug]` añaden `variants` a cada producto, con `id`, `name`, `color`, `finish`, `priceCents` y `canPurchase`. Muestran todas las variantes de un producto no archivado, incluso sin stock, con `canPurchase: false`. No publican cantidades exactas, movimientos o reservas.

Peticiones GET para Apidog, con la migración ya aplicada y el servidor en marcha:

```text
http://localhost:3000/api/categories
http://localhost:3000/api/products?category=test-salas
http://localhost:3000/api/products/test-sofa
http://localhost:3000/api/products?page=1&limit=10&sort=name_asc
```

`test-salas` y `test-sofa` solo existirán después de ejecutar voluntariamente el seed en la base actual de muebles. Los scripts no se ejecutan automáticamente.

## Datos ficticios y limpieza

Si hay pedidos del bloque 07, los comandos de prueba de inventario se bloquean. Para conservar el catálogo usa exclusivamente la [limpieza de pedidos TEST](ORDERS.md#limpieza-de-pedidos-test). El procedimiento de abajo es para probar el ciclo completo del bloque 05, incluida la eliminación del catálogo ficticio.

El seed crea una categoría `test-salas`, dos productos `test-sofa` y `test-mesa`, dos variantes por producto (SKU con prefijo `TEST-`) e inventarios con 5, 2, 0 y 8 unidades. Usa UUID fijos y nombres `[TEST]`. Es transaccional, no sobrescribe registros y aborta si encuentra datos parciales o identificadores en conflicto. Al repetirlo sobre un conjunto íntegro, no cambia los datos ni reinicia existencias. La base actual debe tener aplicadas la migración inicial y la migración de atributos de variantes antes de ejecutar el seed.

Los scripts aceptan la **base actual de muebles** cuando `MUEBLES_TEST_USE_CURRENT_DB=YES` y `MUEBLES_TEST_DATA_CONFIRM=TEST_ONLY:<referencia-del-proyecto>` coinciden con `DATABASE_URL`. Comprueban que `DIRECT_URL` apunte al mismo proyecto si está configurada. Rechazan `NODE_ENV=production` y `VERCEL_ENV=production`. Antes de insertar datos ficticios, una verificación transaccional exige que no existan categorías, productos, variantes, inventario ni otras tablas comerciales ajenas a los identificadores TEST; también rechaza reservas previas y movimientos no reconocidos. Si la base ya contiene el conjunto TEST íntegro, repetir el seed no altera sus existencias. Usa tu `.env` local con las URL actuales y ejecuta en PowerShell:

```powershell
$env:MUEBLES_TEST_USE_CURRENT_DB = "YES"
$env:MUEBLES_TEST_DATA_CONFIRM = "TEST_ONLY:REFERENCIA_DEL_PROYECTO_MUEBLES"
npm run db:seed:test
npm run db:test:integration
npm run db:clean:test
Remove-Item Env:MUEBLES_TEST_USE_CURRENT_DB
Remove-Item Env:MUEBLES_TEST_DATA_CONFIRM
```

No definas `MUEBLES_TEST_DATABASE_URL` al usar este procedimiento. No pegues credenciales en archivos versionados ni en mensajes. Para consultar con Apidog, inicia el servidor usando el mismo `DATABASE_URL` local. La limpieza se ejecuta en una transacción, verifica la propiedad de los UUID y relaciones, y solo elimina filas del conjunto TEST. Aborta si hay datos comerciales ajenos, pedidos, imágenes, paquetes, cualquier reserva u otros movimientos. La prueba de integración elimina las reservas que crea; si queda alguna tras un fallo, revísala y elimínala manualmente antes de limpiar. No usa borrados sin filtros ni restablece la base.

## Verificación

Las pruebas locales sin conexión cubren validación Zod, generación del cliente, TypeScript, ESLint y build. `db:test:integration` prepara los escenarios de consulta pública con variantes, SKU duplicado, stock insuficiente, reserva, liberación, doble transición, consumo y dos reservas simultáneas desde procesos separados. **No se ejecutó contra Supabase**; el resultado depende de aplicar la migración y ejecutar el seed manualmente en la base actual. El script comprueba de nuevo la ausencia de datos comerciales ajenos antes de modificar existencias, restablece el stock de la variante usada y libera las reservas activas que haya creado si falla. La limpieza final es manual.

La política comercial para variantes sin stock (por ejemplo, preventa) y la caducidad automática de reservas permanecen pendientes de definición. Este bloque interpreta disponibilidad de compra como unidades libres mayores que cero.
