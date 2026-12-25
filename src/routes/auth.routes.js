import express from "express";
import * as authController from "../controllers/auth.controller.js";
import * as validate from "../middlewares/validate.middleware.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import {
  authConnectionLimiter,
  authLimiter,
  loginConnectionLimiter,
  loginIpLimiter,
  loginLimiter,
} from "../utils/common.utils.js";

const router = express.Router();

/**
 * @openapi
 * /api/auth/register:
 *   post:
 *     summary: Registrar un nuevo usuario
 *     description: >
 *       Crea un usuario con role USER por defecto.
 *       No requiere autenticación previa.
 *     tags:
 *       - Auth
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/AuthRegister"
 *     responses:
 *       201:
 *         description: Usuario creado correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: string
 *                   example: "User registered"
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       429:
 *         $ref: "#/components/responses/TooManyRequests"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.post(
  "/register",
  authConnectionLimiter,
  authLimiter,
  validate.obligatory(["email", "password", "name"]),
  validate.text({ email: 254, password: 1000, name: 60 }),
  validate.newPassword("password"),
  authController.registerUser,
);

/**
 * @openapi
 * /api/auth/login:
 *   post:
 *     summary: Iniciar sesión
 *     description: >
 *       Autentica al usuario y establece una cookie HTTP-only llamada `token` con el JWT.
 *       No requiere autenticación previa.
 *     tags:
 *       - Auth
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/AuthCredentials"
 *     responses:
 *       200:
 *         description: Login correcto. Se establece la cookie `token` en la respuesta.
 *         headers:
 *           Set-Cookie:
 *             description: "Cookie HTTP-only con el JWT. Nombre: token."
 *             schema:
 *               type: string
 *               example: "token=eyJhbGci...; HttpOnly; Path=/"
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     user:
 *                       type: object
 *                       properties:
 *                         id:
 *                           type: string
 *                           example: "550e8400-e29b-41d4-a716-446655440000"
 *                         name:
 *                           type: string
 *                           example: "Ana"
 *                         email:
 *                           type: string
 *                           example: "ana@example.com"
 *                         role:
 *                           type: string
 *                           example: "USER"
 *       401:
 *         $ref: "#/components/responses/WrongCredentialsError"
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       429:
 *         $ref: "#/components/responses/TooManyRequests"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.post(
  "/login",
  validate.obligatory(["email", "password"]),
  validate.text({ email: 254, password: 1000 }),
  loginConnectionLimiter,
  loginIpLimiter,
  loginLimiter,
  authController.loginUser,
);

/**
 * @openapi
 * /api/auth/demo:
 *   get:
 *     summary: Saber si la demo está disponible
 *     description: Está activa cuando el servidor tiene configurada DEMO_USER_EMAIL.
 *     tags:
 *       - Auth
 *     security: []
 *     responses:
 *       200:
 *         description: Estado de la demo
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     enabled:
 *                       type: boolean
 *                       example: true
 *   post:
 *     summary: Entrar en la cuenta demo
 *     description: >
 *       Abre sesión en una cuenta de cliente compartida, sin contraseña.
 *       Puede comprar, pero no cambiar la cuenta ni publicar reseñas.
 *     tags:
 *       - Auth
 *     security: []
 *     responses:
 *       200:
 *         description: Sesión iniciada. Se establece la cookie `token`.
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       429:
 *         $ref: "#/components/responses/TooManyRequests"
 */
router.get("/demo", authController.getDemoStatus);
router.post("/demo", authConnectionLimiter, authLimiter, authController.loginDemo);

/**
 * @openapi
 * /api/auth/logout:
 *   post:
 *     summary: Cerrar sesión
 *     description: >
 *       Elimina la cookie `token` del cliente.
 *       Requiere una sesión activa (cookie válida).
 *     tags:
 *       - Auth
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Sesión cerrada correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: string
 *                   example: "Sesion cerrada"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.post("/logout", authMiddleware, authController.logout);

export default router;
