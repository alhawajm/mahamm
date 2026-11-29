CREATE TABLE "CaptureReceipt" (
    "actorId" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "taskId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CaptureReceipt_pkey" PRIMARY KEY ("actorId","id")
);

ALTER TABLE "CaptureReceipt" ADD CONSTRAINT "CaptureReceipt_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
