CREATE TABLE "RecurrenceOccurrence" (
    "recurrenceId" TEXT NOT NULL,
    "nominalDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecurrenceOccurrence_pkey" PRIMARY KEY ("recurrenceId", "nominalDate")
);

CREATE INDEX "RecurrenceOccurrence_recurrenceId_dueDate_idx"
    ON "RecurrenceOccurrence"("recurrenceId", "dueDate");

ALTER TABLE "RecurrenceOccurrence" ADD CONSTRAINT "RecurrenceOccurrence_recurrenceId_fkey"
    FOREIGN KEY ("recurrenceId") REFERENCES "Recurrence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
