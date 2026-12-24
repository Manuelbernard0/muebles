# Variantes e inventario

## Cambio de esquema pendiente

`ProductVariant` incorpora `color` y `finish` opcionales. La migración `prisma/migrations/20261223010000_variant_attributes/migration.sql` está preparada, pero **no se ejecutó**. Para aplicar el cambio en tu entorno, después de revisar la conexión `DIRECT_URL`:

```powershell
git pull origin main
npm ci
npx prisma migrate status
npx prisma migrate deploy
npm run db:generate
```

El código nuevo requiere esta migración antes de consultar productos con variantes o crear variantes. No se cambiaron las variables de entorno existentes.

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

`test-salas` y `test-sofa` solo existirán después de ejecutar voluntariamente el seed en la misma base de pruebas que consulta el servidor.

## Datos ficticios y limpieza

El seed crea una categoría `test-salas`, dos productos `test-sofa` y `test-mesa`, dos variantes por producto (SKU con prefijo `TEST-`) e inventarios con 5, 2, 0 y 8 unidades. Usa UUID fijos y nombres `[TEST]`. Es transaccional, no sobrescribe registros y aborta si encuentra datos parciales o identificadores en conflicto. Al repetirlo sobre un conjunto íntegro, no cambia los datos ni reinicia existencias. La base aislada debe tener aplicadas la migración inicial y la migración de atributos de variantes antes de ejecutar el seed.

Los scripts exigen `MUEBLES_TEST_DATABASE_URL` de un **proyecto Supabase de pruebas separado** de `DATABASE_URL` y `DIRECT_URL`, y `MUEBLES_TEST_DATA_CONFIRM=TEST_ONLY:<referencia-del-proyecto>`, donde la referencia debe coincidir con la URL de pruebas. Rechazan `NODE_ENV=production` o `VERCEL_ENV=production`. No se ejecutan en instalaciones ni builds. En PowerShell, configura estas variables para tu proyecto aislado antes de ejecutar:

```powershell
$env:MUEBLES_TEST_DATABASE_URL = "postgresql://...URL_DE_BASE_DE_PRUEBAS..."
$env:MUEBLES_TEST_DATA_CONFIRM = "TEST_ONLY:REFERENCIA_DEL_PROYECTO_DE_PRUEBAS"
npm run db:seed:test
npm run db:test:integration
npm run db:clean:test
Remove-Item Env:MUEBLES_TEST_DATABASE_URL
Remove-Item Env:MUEBLES_TEST_DATA_CONFIRM
```

No pegues credenciales en archivos versionados ni en mensajes. Para consultar con Apidog, apunta `DATABASE_URL` localmente a esa misma base aislada durante la prueba. La limpieza se ejecuta en una transacción, verifica la propiedad de los UUID y relaciones, y solo elimina filas de ese conjunto. Aborta si hay pedidos, imágenes, paquetes, cualquier reserva, otros productos de la categoría o movimientos sin motivo de prueba. La prueba de integración elimina las reservas que crea; si queda alguna tras un fallo, revísala y elimínala manualmente antes de limpiar. No usa borrados sin filtros ni restablece la base.

## Verificación

Las pruebas locales sin conexión cubren validación Zod, generación del cliente, TypeScript, ESLint y build. `db:test:integration` prepara los escenarios de consulta pública con variantes, SKU duplicado, stock insuficiente, reserva, liberación, doble transición, consumo y dos reservas simultáneas desde procesos separados. **No se ejecutó contra Supabase**; el resultado depende de tu base de pruebas después del seed. El script restablece el stock de la variante usada y libera reservas activas que haya creado si falla. La limpieza final es manual.

La política comercial para variantes sin stock (por ejemplo, preventa) y la caducidad automática de reservas permanecen pendientes de definición. Este bloque interpreta disponibilidad de compra como unidades libres mayores que cero.
