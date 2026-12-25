import express from "express";
import * as userControllers from "../controllers/users.controller.js";
import * as validate from "../middlewares/validate.middleware.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import { requiredRole } from "../middlewares/requireRole.middleware.js";
import { blockDemo } from "../middlewares/demo.middleware.js";
import { passwordLimiter } from "../utils/common.utils.js";

const router = express.Router();

/**
 * @openapi
 * /api/users/me:
 *   get:
 *     summary: Obtener perfil del usuario autenticado
 *     description: >
 *       Devuelve únicamente `email` y `role` del usuario autenticado
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Perfil obtenido correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/UserProfile"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 */
router.get("/me", authMiddleware, userControllers.getProfile);

// Las rutas /me van antes que /:id para que "me" no se tome por un id

/**
 * @openapi
 * /api/users/me:
 *   put:
 *     summary: Cambiar el nombre propio
 *     description: Solo cambia el nombre, el resto de campos se ignora.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: ["name"]
 *             properties:
 *               name:
 *                 type: string
 *                 example: "Ana López"
 *     responses:
 *       200:
 *         description: Guardado correctamente
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         description: La cuenta demo no permite hacer esto
 */
router.put(
  "/me",
  authMiddleware,
  blockDemo,
  validate.obligatory(["name"]),
  validate.text({ name: 60 }),
  userControllers.updateMyName,
);

/**
 * @openapi
 * /api/users/me/password:
 *   put:
 *     summary: Cambiar la contraseña propia
 *     description: Pide la contraseña actual. Las sesiones ya abiertas siguen activas hasta que caducan (1 hora).
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: ["currentPassword", "newPassword"]
 *             properties:
 *               currentPassword:
 *                 type: string
 *                 example: "contraseña-actual"
 *               newPassword:
 *                 type: string
 *                 example: "contraseña-nueva"
 *     responses:
 *       200:
 *         description: Guardado correctamente
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         description: La cuenta demo no permite hacer esto
 *       429:
 *         $ref: "#/components/responses/TooManyRequests"
 */
router.put(
  "/me/password",
  authMiddleware,
  blockDemo,
  passwordLimiter,
  validate.obligatory(["currentPassword", "newPassword"]),
  validate.text({ currentPassword: 1000, newPassword: 1000 }),
  validate.newPassword("newPassword"),
  userControllers.updateMyPassword,
);

/**
 * @openapi
 * /api/users:
 *   get:
 *     summary: Obtener todos los usuarios (solo ADMIN)
 *     description: >
 *       Requiere rol ADMIN. Devuelve todos los usuarios sin el campo `password`
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Lista de usuarios obtenida correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: "#/components/schemas/User"
 *       401:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/", authMiddleware, requiredRole, userControllers.getUsers);

/**
 * @openapi
 * /api/users/{id}:
 *   get:
 *     summary: Obtener un usuario por ID (solo ADMIN)
 *     description: >
 *       Requiere rol ADMIN. Devuelve el usuario sin el campo `password`
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         description: UUID del usuario en Prisma
 *         schema:
 *           type: string
 *           example: "550e8400-e29b-41d4-a716-446655440000"
 *     responses:
 *       200:
 *         description: Usuario encontrado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/UserProfile"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/:id", authMiddleware, requiredRole, userControllers.getUserById);

/**
 * @openapi
 * /api/users/{id}:
 *   put:
 *     summary: Actualizar el rol de un usuario (solo ADMIN)
 *     description: >
 *       Requiere rol ADMIN. Actualiza el rol de otro usuario.
 *       El campo `role` es obligatorio y debe ser "USER" o "ADMIN".
 *       Devuelve el usuario completo actualizado sin `password`
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         description: UUID del usuario en Prisma
 *         schema:
 *           type: string
 *           example: "550e8400-e29b-41d4-a716-446655440000"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/UserPut"
 *     responses:
 *       200:
 *         description: Usuario actualizado correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/User"
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.put(
  "/:id",
  authMiddleware,
  requiredRole,
  validate.necessaryOne(["name", "role"]),
  validate.text({ name: 60 }),
  userControllers.updateUser,
);

/**
 * @openapi
 * /api/users/{id}:
 *   delete:
 *     summary: Eliminar un usuario (solo ADMIN)
 *     description: >
 *       Requiere rol ADMIN. Elimina el usuario de forma permanente, con sus carritos
 *       y favoritos. No permite borrar la propia cuenta ni la cuenta demo (403),
 *       ni usuarios con pedidos (409).
 *       Devuelve el objeto User completo que fue eliminado (sin `password`).
 *       Devuelve 404 si el usuario no existe.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         description: UUID del usuario en Prisma
 *         schema:
 *           type: string
 *           example: "550e8400-e29b-41d4-a716-446655440000"
 *     responses:
 *       200:
 *         description: Usuario eliminado. Devuelve el objeto eliminado.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/User"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.delete("/:id", authMiddleware, requiredRole, userControllers.deleteUser);

/**
 * @openapi
 * /api/users:
 *   post:
 *     summary: Crear un usuario (solo ADMIN)
 *     description: Crea la cuenta de otra persona. Si no se indica el rol, será USER.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name: { type: string, maxLength: 60 }
 *               email: { type: string, maxLength: 254 }
 *               password: { type: string, minLength: 8 }
 *               role: { type: string, enum: [USER, ADMIN] }
 *     responses:
 *       201:
 *         description: Usuario creado, sin su contraseña
 *       400:
 *         $ref: "#/components/responses/BadInputError"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       409:
 *         description: Ya existe una cuenta con ese email
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.post(
  "/",
  authMiddleware,
  requiredRole,
  validate.obligatory(["name", "email", "password"]),
  validate.text({ name: 60, email: 254, password: 1000 }),
  validate.newPassword("password"),
  userControllers.createUser,
);

export default router;
