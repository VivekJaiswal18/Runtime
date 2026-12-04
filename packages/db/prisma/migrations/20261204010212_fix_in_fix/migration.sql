/*
  Warnings:

  - Made the column `gitDiff` on table `Fix` required. This step will fail if there are existing NULL values in that column.
  - Made the column `BuildLogs` on table `Fix` required. This step will fail if there are existing NULL values in that column.
  - Made the column `buildSummary` on table `Fix` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "Fix" ALTER COLUMN "gitDiff" SET NOT NULL,
ALTER COLUMN "BuildLogs" SET NOT NULL,
ALTER COLUMN "buildSummary" SET NOT NULL;
