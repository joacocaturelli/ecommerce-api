import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";

import swaggerUi from "swagger-ui-express";
import { swaggerSpec } from "./config/swagger.js";

import indexRoutes from "./routes/index.routes.js";
import productsRoutes from "./routes/products.routes.js";
import authRoutes from "./routes/auth.routes.js";
import reviewsRoutes from "./routes/review.routes.js";
import userRoutes from "./routes/users.routes.js";
import wishListRoutes from "./routes/wishlist.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import orderRoutes from "./routes/orders.routes.js";

import { stripeWebhook } from "./controllers/stripe.controller.js";

import CustomError from "./utils/errors.utils.js";
import errorHandler from "./middlewares/errorHandler.middleware.js";
import { env } from "./config/env.js";
import { limiter } from "./utils/common.utils.js";

const app = express();

app.use(helmet());

const corsOptions = {
  origin: env.CORS_ORIGINS,
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 200,
};

app.use(cors(corsOptions));

app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhook);

app.use(express.json()); // Para leer los datos del body
app.use(express.urlencoded({ extended: true })); // Para leer los datos del body en formato urlencode
app.use(cookieParser());

// Sin body, Express 5 deja req.body como undefined
app.use((req, res, next) => {
  req.body ??= {};
  return next();
});

// 🔑 IMPORTANTE: Configurar Express para confiar en el proxy (Render)
// Esto es necesario para que el rate limiter funcione correctamente
// cuando la app está detrás de un proxy como Render, Nginx, etc.
app.set("trust proxy", 1);

// TEMPORAL: muestra la cadena de proxies para ajustar "trust proxy".
// Solo registra las peticiones que envían la cabecera X-Debug-Ip.
app.use((req, res, next) => {
  if (req.get("x-debug-ip")) {
    console.log("DEBUG-IP", JSON.stringify({
      ip: req.ip,
      socket: req.socket.remoteAddress,
      forwardedFor: req.get("x-forwarded-for"),
      cloudflare: req.get("cf-connecting-ip"),
      netlify: req.get("x-nf-client-connection-ip"),
    }));
  }

  return next();
});

app.use(limiter);

app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use("/", indexRoutes);
app.use("/api/products", productsRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/reviews", reviewsRoutes);
app.use("/api/users", userRoutes);
app.use("/api/wishlist", wishListRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", orderRoutes);

app.use((req, res, next) => {
  return next(new CustomError("notFound"));
});

app.use(errorHandler);

export default app;
