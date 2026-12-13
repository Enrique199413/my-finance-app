# my-finance-app

Aplicación familiar de listas del supermercado y análisis de precios de
productos, con cifrado de extremo a extremo: el contenido de las listas se
cifra en el navegador con la llave maestra de la familia, así que en
Firestore solo se ve ciphertext y metadatos mínimos (fechas, estado).

## Stack

- React 19 + TypeScript + Vite 7
- Tailwind CSS 4
- Firebase: Authentication, Firestore (eur3) y Hosting
- i18next (es/en), Recharts, Framer Motion

Proyecto Firebase: `my-finance-app-dev-5512d`. Producción:
https://finance.famosocheeks.com

## Bóveda (E2EE)

La bóveda es obligatoria: al crear una familia se genera una llave maestra
AES-256-GCM protegida con un PIN de 6 dígitos (PBKDF2). Los miembros que se
unen reciben la llave envuelta con su llave pública RSA tras la aprobación
del administrador. Sin el PIN o la aprobación, los datos no se pueden leer,
ni siquiera desde la consola de Firebase.

Campos cifrados: nombre de lista, presupuesto, tienda, y en cada producto
nombre, importe, cantidad, precio unitario y unidad.

## Desarrollo local

```bash
npm ci
cp .env.example .env   # rellena la configuración web de Firebase
npm run dev
```

Variables necesarias (ver `.env.example`): `VITE_FIREBASE_API_KEY`,
`VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
`VITE_FIREBASE_APP_ID`.

Emuladores de Firebase (Auth, Firestore y Hosting):

```bash
npm run emulators
```

## CI/CD (GitHub Actions)

El despliegue es automático y **sin claves**: GitHub se autentica contra
Google Cloud con Workload Identity Federation (token OIDC temporal por
ejecución), así que no existe ninguna clave privada de cuenta de servicio
que guardar ni rotar.

Workflows en `.github/workflows/`:

| Workflow | Disparador | Qué hace |
| --- | --- | --- |
| `firebase-hosting-merge.yml` | Push a `main` | Build + despliegue a Firebase Hosting (producción), índices y reglas de Firestore |
| `firebase-hosting-pull-request.yml` | Pull request | Build + despliegue a un canal de preview temporal (caduca a los 7 días) y comentario en el PR con la URL |

Detalles:

- Los cambios que solo tocan archivos Markdown (`**.md`) no disparan
  despliegue ni preview.
- La configuración web de Firebase entra al build desde los secretos del
  repositorio `VITE_FIREBASE_*`.
- La cuenta de servicio
  `github-actions-hosting@my-finance-app-dev-5512d.iam.gserviceaccount.com`
  tiene solo los roles Firebase Hosting Admin, Cloud Datastore Index Admin,
  Firebase Rules Admin y Service Usage Consumer. El pool de identidad
  `github-actions` solo acepta tokens de este repositorio.
- Cada dominio de preview nuevo debe añadirse a los dominios autorizados de
  Firebase Authentication para poder iniciar sesión con Google en él.

## Firestore

- `firestore.indexes.json` es la fuente de verdad y se despliega en CI.
  Hoy no hay índices compuestos: las consultas del súper solo ordenan por
  fecha dentro de la subcolección de cada familia.
- `firestore.rules` también se despliega en CI. Solo son accesibles
  `users`, `familyMembers`, `families` y sus subcolecciones `escrow` y
  `shoppingLists`; todo lo demás queda denegado por defecto.
