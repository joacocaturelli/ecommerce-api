-- PostgreSQL no indexa las claves foráneas: sin estos índices, ver los pedidos
-- de un usuario recorre las dos tablas enteras

-- CreateIndex
CREATE INDEX "orders_user_id_created_at_idx" ON "orders"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");
