# muebles

Plataforma de e-commerce de mobiliario. El proyecto parte de Next.js con App Router y TypeScript. Su desarrollo seguirá un monolito modular y una metodología Backend First.

## Estado actual

Este primer bloque contiene la configuración base y las dependencias de Prisma ORM y Zod. Aún no hay esquema de base de datos, migraciones, endpoints ni lógica de negocio. La página existente es la plantilla inicial de Next.js.

## Requisitos

- Node.js 22.12+ o 24+ (recomendado: 24 LTS)
- npm y acceso al registro de paquetes
- PostgreSQL en Supabase para los bloques posteriores

## Inicio local

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Rellena `DATABASE_URL` en `.env.local` cuando se configure la base de datos. No se necesita una conexión para verificar este bloque. En PowerShell, copia el archivo con `Copy-Item .env.example .env.local`.

## Verificación

```bash
npm run typecheck
npm run lint
npm run build
```

`npm run check` ejecuta las tres comprobaciones anteriores. El despliegue en Vercel se preparará en un bloque posterior.
