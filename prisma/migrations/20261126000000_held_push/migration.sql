-- A null marker leaves existing and in-app-only notifications out of the push queue.
ALTER TABLE "Notification" ADD COLUMN "pushHeldAt" TIMESTAMPTZ(3);

CREATE INDEX "Notification_pushHeldAt_idx" ON "Notification"("pushHeldAt");
