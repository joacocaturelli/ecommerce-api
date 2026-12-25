import { Category } from "@prisma/client";
import CustomError from "../utils/errors.utils.js";
import { isPasswordLeaked } from "../utils/leakedPassword.utils.js";

export const obligatory = (fields) => {
  return (req, res, next) => {
    for (const field of fields) {
      const value = req.body[field];

      if (value === undefined || value === null || value === "") {
        return next(new CustomError("badInput"));
      }
    }

    return next();
  };
};

export const necessaryOne = (fields, options = {}) => {
  return (req, res, next) => {
    let hasValue = false;

    for (const field of fields) {
      const value = req.body[field];

      if (value !== undefined && value !== null && value !== "") {
        hasValue = true;
        break;
      }
    }

    // Comprueba si el middleware acepta archivos y si se recibió uno.
    if (options.file && req.file) {
      hasValue = true;
    }

    if (!hasValue) {
      return next(new CustomError("missingInput"));
    }

    return next();
  };
};

// Comprueba que los campos enviados sean texto y no superen su longitud máxima.
// Los que no se envían se ignoran: para exigirlos está obligatory.
// Ejemplo: text({ name: 60, email: 254 })
export const text = (maxLengths) => {
  return (req, res, next) => {
    for (const [field, maxLength] of Object.entries(maxLengths)) {
      const value = req.body[field];

      if (value === undefined) continue;

      if (typeof value !== "string") {
        return next(new CustomError("badInput"));
      }

      if (value.length > maxLength) {
        return next(
          new CustomError("badInput", `Has superado el máximo de ${maxLength} caracteres`),
        );
      }
    }

    return next();
  };
};

// La categoría es opcional, pero si se envía tiene que existir
export const category = (req, res, next) => {
  const value = req.body.category;

  if (value !== undefined && !Object.values(Category).includes(value)) {
    return next(new CustomError("badInput", "La categoría no es válida"));
  }

  return next();
};

// Para contraseñas nuevas, al registrarse o al cambiarla
export const newPassword = (field) => {
  return async (req, res, next) => {
    const password = req.body[field];

    if (password.length < 8) {
      return next(
        new CustomError("badInput", "La contraseña debe tener al menos 8 caracteres"),
      );
    }

    if (await isPasswordLeaked(password)) {
      return next(
        new CustomError(
          "badInput",
          "Esa contraseña aparece en listas de contraseñas filtradas, elige otra",
        ),
      );
    }

    return next();
  };
};

export const removeEmptyMultipartFields = (req, res, next) => {
  for (const key in req.body) {
    if (req.body[key] === "") {
      delete req.body[key];
    }
  }

  return next();
};
