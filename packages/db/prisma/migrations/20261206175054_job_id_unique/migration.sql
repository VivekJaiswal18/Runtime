/*
  Warnings:

  - A unique constraint covering the columns `[jobId]` on the table `Fix` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "Fix_jobId_key" ON "Fix"("jobId");
