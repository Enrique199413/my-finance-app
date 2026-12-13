# my-finance-app

Aplicación web de finanzas personales y familiares: cuentas, transacciones, categorías, presupuestos, deudas, ingresos programados e importación de movimientos con borradores.

## Stack

- React 19 + TypeScript + Vite 7
- Tailwind CSS 4
- Firebase: Authentication, Firestore (eur3) y Hosting
- i18next (es/en), Recharts, Framer Motion

Proyecto Firebase: `my-finance-app-dev-5512d`.

## Desarrollo local

```bash
npm ci
cp .env.example .env   # rellena la configuración web de Firebase
npm run dev
```

Variables necesarias (ver `.env.example`): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.

Emuladores de Firebase (Auth, Firestore y Hosting):

```bash
npm run emulators
```

## CI/CD (GitHub Actions)

El despliegue es automático y **sin claves**: GitHub se autentica contra Google Cloud con Workload Identity Federation (token OIDC temporal por ejecución), así que no existe ninguna clave privada de cuenta de servicio que guardar ni rotar.

Workflows en `.github/workflows/`:

| Workflow | Disparador | Qué hace |
| --- | --- | --- |
| `firebase-hosting-merge.yml` | Push a `main` | Build + despliegue a Firebase Hosting (producción) y de los índices de Firestore |
| `firebase-hosting-pull-request.yml` | Pull request | Build + despliegue a un canal de preview temporal (caduca a los 7 días) |

Detalles:

- Los cambios que solo tocan archivos Markdown (`**.md`) no disparan despliegue ni preview.
- La configuración web de Firebase entra al build desde los secretos del repositorio `VITE_FIREBASE_*`.
- La cuenta de servicio `github-actions-hosting@my-finance-app-dev-5512d.iam.gserviceaccount.com` tiene solo los roles Firebase Hosting Admin, Cloud Datastore Index Admin y Service Usage Consumer. El pool de identidad `github-actions` solo acepta tokens de este repositorio.
- Las reglas de Firestore (`firestore.rules`) todavía se despliegan a mano.

## Índices de Firestore

`firestore.indexes.json` es la fuente de verdad y se despliega en CI junto con Hosting.

- Toda consulta parte de `familyId ==` (clave de tenant), que va primero en cada índice compuesto, seguido del campo de orden/rango (normalmente la fecha).
- Nada de índices especulativos: un índice nuevo se añade al archivo en el mismo PR que introduce la consulta que lo necesita. Un índice creado desde la consola y no añadido al archivo se eliminará en el siguiente despliegue.
- Los filtros secundarios (cuenta, categoría, tipo) se aplican en cliente sobre el rango de fechas, para no multiplicar índices compuestos.
- Un índice nuevo tarda en construirse: si el código depende de él, despliega el índice en un PR previo.

