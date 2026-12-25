# Mi Tiendita Online — Backend

[![Keep Databases Alive](https://github.com/joacocaturelli/ecommerce-api/actions/workflows/keep-databases-alive.yml/badge.svg)](https://github.com/joacocaturelli/ecommerce-api/actions/workflows/keep-databases-alive.yml)

API REST de una tienda de ropa Full Stack, hecha con **Node.js**, **Express**, **PostgreSQL** y **MongoDB**. Gestiona cuentas, catálogo, carrito, pagos con Stripe, pedidos, reseñas y el panel de administración.

**[Ver la tienda](https://mitienditaonline.netlify.app)** · [Documentación de la API](https://backend-e-commerce-keoz.onrender.com/api/docs) · [Repositorio del frontend](https://github.com/joacocaturelli/ecommerce-frontend)

![Panel de administración](https://raw.githubusercontent.com/joacocaturelli/ecommerce-frontend/main/docs/capturas/panel-resumen.webp)

## Pruébala en un minuto

Entra en la [tienda](https://mitienditaonline.netlify.app), pulsa **Iniciar sesión** y después **Entrar como demo**. Puedes pagar con la tarjeta de prueba de Stripe `4242 4242 4242 4242`, cualquier fecha futura y cualquier CVC. No se cobra nada.

El servidor es gratuito y se duerme: la primera carga puede tardar cerca de un minuto. Hay más capturas en el [repositorio del frontend](https://github.com/joacocaturelli/ecommerce-frontend#capturas).

## Funcionalidades

- **Cuentas:** registro, sesión, perfil editable y cuenta demo.
- **Catálogo:** productos con categorías, stock e imágenes en Cloudinary.
- **Compra:** carrito, pago con Stripe y pedidos.
- **Opiniones:** reseñas y lista de deseos.
- **Administración:** resumen de la tienda y gestión de productos, usuarios, reseñas y pedidos.
- **Documentación** de todas las rutas con Swagger.

## Tecnologías

| Para qué | Con qué |
|---|---|
| Servidor | Node.js 24, Express 5 |
| Usuarios, productos, carritos y pedidos | PostgreSQL (Supabase) con Prisma |
| Reseñas y lista de deseos | MongoDB (Atlas) con Mongoose |
| Pagos e imágenes | Stripe y Cloudinary |
| Pruebas | Jest y PGlite |
| Despliegue | Render y GitHub Actions |

## Decisiones técnicas

### Pagos

- **Stripe confirma el pago, no el navegador.** El pedido se marca como pagado cuando llega el webhook con una firma válida.
- **No se puede pagar dos veces el mismo carrito.** Al empezar un pago nuevo se cierra el anterior, y el carrito se bloquea en la base de datos mientras se crea el pedido.
- **Cada pedido guarda el nombre y el precio de sus productos,** así que no cambia aunque se editen después.

### Datos

- **Un solo carrito activo por usuario,** garantizado por un índice único parcial y no solo por el código. Resiste varias peticiones a la vez.
- **Los productos con pedidos se desactivan en lugar de borrarse,** para no romper el historial.

### Seguridad

- **El rol de administrador se consulta en cada petición.** Si se le quita a alguien, pierde el acceso al momento.
- **La sesión va en una cookie HTTP-only** y las contraseñas se guardan con bcrypt.
- **Se rechazan las contraseñas filtradas** con Have I Been Pwned, enviando solo los 5 primeros caracteres de su huella.
- **RLS está activado en todas las tablas,** para que la API pública de Supabase no dé acceso a los datos.
- **Hay límite de peticiones por visitante,** además de Helmet y CORS.

## Estructura

```text
prisma/           Esquema y migraciones
src/
├── config/       Conexiones y variables de entorno
├── routes/       Rutas y su documentación Swagger
├── middlewares/  Sesión, roles, validación y errores
├── controllers/  Leen la petición y responden
├── services/     Lógica de negocio y acceso a datos
├── models/       Modelos de MongoDB
└── utils/
tests/
```

Una petición pasa por ruta → middlewares → controlador → servicio → base de datos.

## Instalación

Necesitas Node.js 24, una base de datos PostgreSQL, otra MongoDB y cuentas gratuitas de Stripe (en modo prueba) y Cloudinary.

```bash
git clone https://github.com/joacocaturelli/ecommerce-api.git
cd ecommerce-api
npm install
```

Copia `.env.example` como `.env` y rellena sus valores. Después crea las tablas y arranca el servidor:

```bash
npx prisma migrate deploy
npx prisma generate
npm run dev
```

La API queda en `http://localhost:3000` y su documentación en `http://localhost:3000/api/docs`.

## Tests

```bash
npm test
```

Usan un Postgres en memoria con las migraciones reales y un Stripe simulado. No necesitan `.env` ni tocan las bases de datos reales. GitHub Actions los ejecuta en cada pull request.

## Mantenimiento de las bases de datos (planes gratuitos)

Tanto Supabase como MongoDB Atlas pausan los proyectos gratuitos inactivos, así que un workflow de GitHub Actions (`.github/workflows/keep-databases-alive.yml`) mantiene ambos activos:

- **Supabase (PostgreSQL):** ejecuta una consulta SQL real tres veces al día a través del pooler en modo sesión (compatible con IPv4, que es lo que ofrecen los runners de GitHub).
- **MongoDB Atlas:** abre una conexión y consulta la base de datos una vez al día.
- **El propio workflow:** se reactiva a sí mismo a diario, porque GitHub desactiva los workflows programados de repositorios públicos tras 60 días sin actividad.

El badge al inicio del README muestra el estado de la última ejecución.

## Sobre el proyecto

Nació como proyecto del bootcamp de Desarrollo Web Full Stack de The Bridge y lo he seguido mejorando después.
