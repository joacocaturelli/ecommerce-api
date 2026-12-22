const errors = {
  badInput: {
    statusCode: 400,
    message: "Los datos enviados no son válidos",
  },

  missingInput: {
    statusCode: 400,
    message: "Faltan datos obligatorios",
  },

  wrongCredentials: {
    statusCode: 401,
    message: "Email o contraseña incorrectos",
  },

  noToken: {
    statusCode: 401,
    message: "Inicia sesión para continuar",
  },

  forbidden: {
    statusCode: 403,
    message: "No tienes permiso para hacer esto",
  },

  notFound: {
    statusCode: 404,
    message: "No encontrado",
  },

  conflict: {
    statusCode: 409,
    message: "Ya existe",
  },

  alreadyPaid: {
    statusCode: 409,
    message: "Este carrito ya está pagado, estamos procesando tu pedido",
  },

  checkoutInProgress: {
    statusCode: 409,
    message: "Ya hay otro pago en curso para este carrito, inténtalo de nuevo",
  },

  unavailable: {
    statusCode: 409,
    message: "Hay productos que ya no están disponibles",
  },

  badError: {
    statusCode: 500,
    message: "Algo ha salido mal",
  },
};

export default class CustomError extends Error {
  // message permite explicar el caso concreto en lugar del texto general
  constructor(errorType, message) {
    const error = errors[errorType] ?? errors.badError;

    super(message ?? error.message);

    this.name = "CustomError";
    this.statusCode = error.statusCode;
  }
}
