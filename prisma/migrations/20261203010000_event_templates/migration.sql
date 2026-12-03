CREATE TABLE "EventRequestBatch" (
    "id" TEXT NOT NULL,

    CONSTRAINT "EventRequestBatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EventPlanStep" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "templateItemId" TEXT,
    "title" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL,
    "assignedOwnerId" TEXT,
    "taskId" TEXT,

    CONSTRAINT "EventPlanStep_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EventPlanReceipt" (
    "actorId" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "projectId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "requested" INTEGER NOT NULL,
    "unassigned" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EventPlanReceipt_pkey" PRIMARY KEY ("actorId", "id")
);

ALTER TABLE "Task" ADD COLUMN "eventRequestBatchId" TEXT;
ALTER TABLE "Notification"
    ADD COLUMN "eventRequestBatchId" TEXT,
    ADD COLUMN "batchPushHeldAt" TIMESTAMPTZ(3);

CREATE INDEX "Task_eventRequestBatchId_idx" ON "Task"("eventRequestBatchId");
CREATE INDEX "Notification_eventRequestBatchId_idx" ON "Notification"("eventRequestBatchId");
CREATE INDEX "Notification_batchPushHeldAt_idx" ON "Notification"("batchPushHeldAt");
CREATE INDEX "EventPlanStep_projectId_sortOrder_idx" ON "EventPlanStep"("projectId", "sortOrder");

ALTER TABLE "Task" ADD CONSTRAINT "Task_eventRequestBatchId_fkey"
    FOREIGN KEY ("eventRequestBatchId") REFERENCES "EventRequestBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_eventRequestBatchId_fkey"
    FOREIGN KEY ("eventRequestBatchId") REFERENCES "EventRequestBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EventPlanStep" ADD CONSTRAINT "EventPlanStep_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventPlanStep" ADD CONSTRAINT "EventPlanStep_templateItemId_fkey"
    FOREIGN KEY ("templateItemId") REFERENCES "TemplateItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
