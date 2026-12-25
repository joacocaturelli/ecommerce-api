-- Un solo carrito activo por usuario. Los ya comprados no cuentan.
CREATE UNIQUE INDEX "carts_one_active_per_user" ON "carts"("user_id") WHERE "status" = 'ACTIVE';
