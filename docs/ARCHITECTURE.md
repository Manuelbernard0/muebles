# Arquitectura de muebles

## Alcance y disposición

`muebles` es un monolito modular con Next.js App Router y TypeScript. Todos los módulos se ejecutan en la misma aplicación. Esta página fija la ubicación y los límites de responsabilidad. El esquema y la migración inicial están documentados en [DATABASE.md](DATABASE.md); las rutas públicas del catálogo se describen en [API.md](API.md).

```text
src/
  app/            Rutas y futuros endpoints de Next.js
  modules/        Capacidades de negocio
  integrations/   Adaptadores de servicios externos
  lib/            Configuración y utilidades técnicas compartidas
  types/          Tipos compartidos cuando exista un contrato común real
prisma/           Esquema y migraciones de PostgreSQL
tests/            Pruebas automatizadas
docs/             Decisiones y documentación técnica
```

`public/` y los archivos de configuración permanecen en la raíz, conforme a la convención de Next.js. El alias `@/*` apunta a `src/*`.

## Límites

- `src/app/` recibe solicitudes, compone respuestas y delega en los módulos. No contiene reglas de negocio ni acceso directo a proveedores externos o a Prisma.
- `src/modules/` contiene las reglas y los casos de uso de cada capacidad. Cada módulo es dueño de sus decisiones y de sus datos; otros módulos se comunican mediante contratos explícitos cuando se implementen.
- `src/integrations/` encapsulará clientes de Supabase y proveedores externos. No decidirá políticas de catálogo, pedidos, pagos ni otros dominios.
- `src/lib/` alojará configuración y utilidades técnicas reutilizables. No será un depósito de lógica de negocio.
- `src/types/` se reservará para contratos realmente compartidos. Los tipos específicos permanecerán junto al módulo que los define.
- `prisma/` alojará el esquema y las migraciones. El acceso a datos se organizará desde los módulos; las rutas no consultarán Prisma directamente.
- `tests/` contendrá pruebas de módulos e integraciones cuando haya comportamiento que probar.

Los módulos podrán depender de utilidades compartidas y de contratos publicados por otros módulos. Se evitarán dependencias circulares y el acceso a detalles internos de otro módulo. Las llamadas a servicios externos pasarán por `src/integrations/`.

## Módulos previstos

Los nombres siguientes describen responsabilidades futuras; todavía no existen directorios ni implementaciones para ellos.

| Módulo | Responsabilidad | Límite principal |
| --- | --- | --- |
| Catálogo (`catalog`) | Información comercial y publicación de muebles | No decide disponibilidad física ni precios cobrados en un pedido ya confirmado. |
| Inventario (`inventory`) | Existencias y reservas | No administra fichas comerciales ni el estado de pagos. |
| Carrito (`cart`) | Selección temporal de artículos y cantidades | No confirma pedidos ni cobra. |
| Checkout (`checkout`) | Coordinar la validación y confirmación de una compra | Delega existencias, cobro, envío y creación del pedido a sus responsables. |
| Pedidos (`orders`) | Registro y ciclo de vida del pedido | No ejecuta cobros ni transporta paquetes. |
| Pagos (`payments`) | Intenciones, resultados y conciliación de cobros | La comunicación con la pasarela queda en integraciones. |
| Envíos (`shipping`) | Opciones, tarifas y seguimiento de entregas | La comunicación con transportistas queda en integraciones. |
| Autenticación (`auth`) | Identidad, sesión y autorización | No define reglas comerciales de otros módulos. |
| Gestión de imágenes (`images`) | Referencias, metadatos y reglas de uso de imágenes | El almacenamiento externo queda en integraciones. |
| Notificaciones (`notifications`) | Composición y despacho de avisos | El transporte por correo u otros canales queda en integraciones. |

Los [pedidos](ORDERS.md) reutilizan el [carrito](API.md#post-apicartvalidate), el catálogo y el [inventario](INVENTORY.md) dentro de una transacción compartida. Solo la creación de pedidos es pública. La consulta, la cancelación y el vencimiento son operaciones internas.
