import express from "express";
import * as adminController from "../controllers/admin.controller.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import { requiredRole } from "../middlewares/requireRole.middleware.js";

const router = express.Router();

// Todo lo que cuelga de /api/admin es solo para ADMIN
router.use(authMiddleware, requiredRole);

/**
 * @openapi
 * /api/admin/summary:
 *   get:
 *     summary: Resumen de la tienda (solo ADMIN)
 *     description: >
 *       Totales de productos, usuarios, reseñas y pedidos, ingresos de los pedidos pagados y productos activos con 5 unidades o menos.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Resumen de la tienda
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/AdminSummary"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/summary", adminController.getSummary);

/**
 * @openapi
 * /api/admin/reviews:
 *   get:
 *     summary: Todas las reseñas (solo ADMIN)
 *     description: >
 *       Las más recientes primero. user o product son null si ya se borraron.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Todas las reseñas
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
 *                     $ref: "#/components/schemas/AdminReview"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/reviews", adminController.getReviews);

/**
 * @openapi
 * /api/admin/reviews/{id}:
 *   delete:
 *     summary: Borrar una reseña (solo ADMIN)
 *     description: >
 *       Elimina la reseña de forma permanente.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Borrar una reseña
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/Review"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.delete("/reviews/:id", adminController.deleteReview);

/**
 * @openapi
 * /api/admin/orders:
 *   get:
 *     summary: Todos los pedidos (solo ADMIN)
 *     description: >
 *       Los pedidos de todos los clientes, los más recientes primero.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Todos los pedidos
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
 *                     $ref: "#/components/schemas/AdminOrder"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/orders", adminController.getOrders);

/**
 * @openapi
 * /api/admin/orders/{id}:
 *   get:
 *     summary: Detalle de un pedido (solo ADMIN)
 *     description: >
 *       El pedido con sus productos y su cliente.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Detalle de un pedido
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/AdminOrder"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.get("/orders/:id", adminController.getOrderById);

/**
 * @openapi
 * /api/admin/orders/{id}/cancel:
 *   put:
 *     summary: Cancelar un pedido pendiente (solo ADMIN)
 *     description: >
 *       Cierra su pago en Stripe y lo marca como cancelado. Los pedidos pagados no se pueden cancelar.
 *     tags:
 *       - Admin
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Cancelar un pedido pendiente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: "#/components/schemas/AdminOrder"
 *       401:
 *         $ref: "#/components/responses/NoTokenError"
 *       403:
 *         $ref: "#/components/responses/UnauthorizedError"
 *       404:
 *         $ref: "#/components/responses/NotFoundError"
 *       409:
 *         description: El pedido no está pendiente de pago o acaba de cambiar
 *       500:
 *         $ref: "#/components/responses/ServerError"
 */
router.put("/orders/:id/cancel", adminController.cancelOrder);

export default router;
