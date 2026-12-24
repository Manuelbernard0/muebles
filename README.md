# muebles

Plataforma de e-commerce de mobiliario. El proyecto parte de Next.js con App Router y TypeScript. Su desarrollo seguirá un monolito modular y una metodología Backend First.

## Estado actual

La base contiene Next.js, Prisma ORM y Zod. La estructura del monolito modular está descrita en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); el esquema y las migraciones se explican en [docs/DATABASE.md](docs/DATABASE.md). La API pública de catálogo y los servicios de variantes e inventario se documentan en [docs/API.md](docs/API.md) y [docs/INVENTORY.md](docs/INVENTORY.md). La migración inicial ya fue aplicada por el propietario; la migración de atributos de variantes permanece pendiente. La página existente es la plantilla inicial de Next.js, en `src/app/`.

## Requisitos

- Node.js 22.12+ o 24+ (recomendado: 24 LTS)
- npm y acceso al registro de paquetes
- PostgreSQL en Supabase para los bloques posteriores

## Inicio local

```bash
npm ci
cp .env.example .env
npm run dev
```

Para los comandos de Prisma, copia `.env.example` a `.env` en PowerShell con `Copy-Item .env.example .env` y rellena `DATABASE_URL` y `DIRECT_URL`. No se necesita una conexión para validar el esquema ni generar el cliente. Las instrucciones de migración están en `docs/DATABASE.md`.

## Verificación

```bash
npm run typecheck
npm run lint
npm run build
```

`npm run check` ejecuta las tres comprobaciones anteriores. El despliegue en Vercel se preparará en un bloque posterior.
