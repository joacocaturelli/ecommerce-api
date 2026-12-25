import multer from "multer";
import CustomError from "../utils/errors.utils.js";

// Convierte los errores de las librerías causados por una petición
// incorrecta (JSON mal formado, archivo no válido...) en errores 400
const toCustomError = (error) => {
  if (error instanceof CustomError) {
    return error;
  }

  if (error instanceof multer.MulterError) {
    return error.code === "LIMIT_FILE_SIZE"
      ? new CustomError("badInput", "La imagen no puede superar los 5 MB")
      : new CustomError("badInput");
  }

  // Express y body-parser indican con un status 4xx que el fallo es del cliente
  if (error.status >= 400 && error.status < 500) {
    return new CustomError("badInput");
  }

  return new CustomError("badError");
};

export default (error, req, res, next) => {
  const customError = toCustomError(error);

  // El cliente solo recibe un mensaje general, así que guardamos el error real
  if (customError.statusCode >= 500) {
    console.error(`${req.method} ${req.path}`, error);
  }

  return res.status(customError.statusCode).json({
    ok: false,
    error: customError.message,
  });
};
