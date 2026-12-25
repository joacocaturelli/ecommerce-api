import * as adminService from "../services/admin.service.js";

// Todas las rutas del panel hacen lo mismo: llamar al service y responder
const respond = (action) => async (req, res, next) => {
  try {
    const result = await action(req.params);

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const getSummary = respond(() => adminService.getSummary());
export const getReviews = respond(() => adminService.getReviews());
export const deleteReview = respond(({ id }) => adminService.deleteReview(id));
export const getOrders = respond(() => adminService.getOrders());
export const getOrderById = respond(({ id }) => adminService.getOrderById(id));
export const cancelOrder = respond(({ id }) => adminService.cancelOrder(id));
