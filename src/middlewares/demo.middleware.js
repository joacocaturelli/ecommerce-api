import CustomError from "../utils/errors.utils.js";
import { isDemoEmail } from "../utils/common.utils.js";

// La cuenta demo la comparten todos los visitantes: puede comprar,
// pero no cambiar la cuenta ni publicar nada. Va después de authMiddleware.
export const blockDemo = (req, res, next) => {
  if (isDemoEmail(res.locals.email)) {
    return next(new CustomError("forbidden", "La cuenta demo no permite hacer esto"));
  }

  return next();
};
