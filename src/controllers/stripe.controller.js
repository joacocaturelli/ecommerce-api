import stripe from "../config/stripe.js";
import { env } from "../config/env.js";
import CustomError from "../utils/errors.utils.js";
import {
  handleCheckoutSessionCompleted,
  handleCheckoutSessionCancelled,
} from "../services/stripe.service.js";

export const stripeWebhook = async (req, res, next) => {
  const signature = req.headers["stripe-signature"];

  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.log("Error verificando webhook de Stripe:", error.message);
    return next(new CustomError("badInput", "Firma de Stripe no válida"));
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        await handleCheckoutSessionCompleted(event.data.object);
        break;
      }

      case "checkout.session.expired": {
        await handleCheckoutSessionCancelled(event.data.object);
        break;
      }

      default: {
        break;
      }
    }

    return res.json({
      ok: true,
      content: {
        type: event.type,
      },
    });
  } catch (error) {
    // El pedido no existe o la sesión no es de la tienda: reintentar no lo
    // arregla, y Stripe desactiva el webhook si acumula errores. Se registra
    // con la sesión por si hay que devolver el pago a mano.
    if (error instanceof CustomError) {
      console.error(
        `Evento de Stripe sin pedido: ${event.type}, sesión ${event.data.object.id}`,
      );
      return res.json({ ok: true, content: { type: event.type } });
    }

    // Un fallo temporal sí da error, para que Stripe lo reintente
    console.log("Error procesando evento de Stripe:", error.message);
    return next(error);
  }
};
