-- CreateEnum
CREATE TYPE "Category" AS ENUM ('TOPS', 'PANTS', 'DRESSES', 'OUTERWEAR', 'ACCESSORIES');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "category" "Category";
