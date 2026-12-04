/*
  Warnings:

  - You are about to drop the column `projectId` on the `Fix` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "Fix" DROP COLUMN "projectId",
ADD COLUMN     "gitDiff" TEXT;
