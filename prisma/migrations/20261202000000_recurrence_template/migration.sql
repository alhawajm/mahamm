ALTER TABLE "Recurrence"
    ADD COLUMN "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "sourceTaskId" TEXT;
