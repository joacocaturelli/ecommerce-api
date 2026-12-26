# Pruebas de carga

Simulan visitantes de la tienda con [k6](https://k6.io) para medir cómo responde la API. Todo ocurre en local, con un PostgreSQL y un MongoDB reales que se crean al empezar y se descartan al terminar. No usan el `.env` ni tocan las bases de datos de producción.

## Resultados

Medidos el 26 de diciembre de 2026. Los datos completos están en [`resultados/`](resultados).

### Visitas de compra

Cada visita entra en su cuenta, ve el catálogo, abre un producto con sus reseñas, lo añade al carrito, lo quita y consulta sus pedidos, con pausas de 1 a 3 segundos.

| Usuarios simulados a la vez | Peticiones | Peticiones/s | Latencia media | Latencia p95 | Errores |
|---:|---:|---:|---:|---:|---:|
| 100 | 5.576 | 82 | 11 ms | 56 ms | 0 % |
| 500 | 27.808 | 404 | 19 ms | 91 ms | 0 % |

Con 500 usuarios, el paso más lento es iniciar sesión (p95 de 220 ms), porque bcrypt es costoso a propósito. El resto tiene un p95 inferior a 35 ms.

Estas cifras son anteriores a los índices del apartado siguiente.

### Índices en los pedidos: antes y después

Consultar los pedidos de un usuario recorría enteras las tablas de pedidos y de sus productos. Con un índice en cada una (migración `add_order_indexes`), la latencia de `GET /api/orders` baja así:

| Pedidos en la base de datos | p95 sin índices | p95 con índices | Reducción |
|---:|---:|---:|---:|
| 20.000 (10 por usuario) | 8,7 ms | 3,8 ms | 56 % |
| 200.000 (100 por usuario) | 245 ms | 5,7 ms | 98 % |

Son 50 peticiones por segundo durante 10 segundos. Cada versión se midió 3 veces, alternándolas sobre los mismos datos, y se muestra la mediana. No hubo errores.

### Otras comprobaciones

- **Carritos duplicados: 0.** 50 usuarios sin carrito enviaron 20 peticiones simultáneas cada uno (1.000 en total). Cada uno acabó con un solo carrito y sin perder unidades.
- **Límite de peticiones:** de 300 peticiones seguidas de un mismo visitante, pasaron 100 y se rechazaron 200.

### Condiciones

- Intel Core i5-11400H, 16 GB de RAM, Windows 11 y Node.js 24. k6, la API y las bases de datos comparten el mismo equipo.
- 53 productos, 2.000 usuarios, 20.000 pedidos (200.000 en la segunda comparación) y 20 reseñas por producto, todos ficticios.
- 10 segundos de subida, 45 con todos los usuarios y 5 de bajada. Una ejecución por prueba, salvo en la comparación de índices.
- Son usuarios simulados y no hay latencia de red: **no representan los tiempos de la web publicada**, que usa planes gratuitos.
- El límite de peticiones sigue activo. Cada visita llega con una IP distinta, como en producción.
- No incluye el pago, porque mediría a Stripe.

## Cómo repetirlas

Necesitas las dependencias del backend instaladas (`npm install` y `npx prisma generate` en la raíz) y k6. En Windows:

```bash
winget install GrafanaLabs.k6
```

En otros sistemas, sigue la [guía de instalación](https://grafana.com/docs/k6/latest/set-up/install-k6/). También puedes indicar la ruta del ejecutable en la variable `K6_BIN`.

```bash
cd load-tests
npm install
npm run compra -- 100 compra-100
npm run compra -- 500 compra-500
npm run carrito -- 50
npm run limite
npm run indices
```

Para comparar los índices con 200.000 pedidos, define antes la variable `PEDIDOS_POR_USUARIO=100`.

El primer número son los usuarios y el segundo valor, el nombre del fichero de resultados. La primera vez se descarga MongoDB. Ejecútalas de una en una: a la vez, competirían por el procesador y falsearían los tiempos.
