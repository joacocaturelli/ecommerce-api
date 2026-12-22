// Bloquea la fila del carrito hasta que termine la transacción.
// El checkout y los webhooks de Stripe modifican el mismo carrito y pedido:
// así esperan su turno en lugar de pisarse los cambios.
export const lockCart = (tx, cartId) =>
  tx.$queryRaw`SELECT id FROM carts WHERE id = ${cartId} FOR UPDATE`;
