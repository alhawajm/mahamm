ALTER TABLE "Attachment" ADD COLUMN "hasThumbnail" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Attachment_taskId_createdAt_id_idx" ON "Attachment"("taskId", "createdAt", "id");
CREATE INDEX "Attachment_storageKey_idx" ON "Attachment"("storageKey");

CREATE TABLE "AttachmentUploadReceipt" (
    "actorId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "uploadId" UUID NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,

    CONSTRAINT "AttachmentUploadReceipt_pkey" PRIMARY KEY ("actorId", "taskId", "uploadId")
);

CREATE TABLE "AttachmentCleanup" (
    "storageKey" TEXT NOT NULL,
    "notBefore" TIMESTAMPTZ(3) NOT NULL,
    "claimedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AttachmentCleanup_pkey" PRIMARY KEY ("storageKey")
);

CREATE INDEX "AttachmentCleanup_notBefore_idx" ON "AttachmentCleanup"("notBefore");

-- A hard-deleted task removes its attachments through the existing foreign key.
-- Capture the storage key for both direct and cascaded removals in that transaction.
CREATE FUNCTION enqueue_attachment_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."storageKey" LIKE 'mahamm/attachments/v1/%' THEN
        INSERT INTO "AttachmentCleanup" ("storageKey", "notBefore")
        VALUES (OLD."storageKey", 'epoch'::timestamptz)
        ON CONFLICT ("storageKey") DO NOTHING;
    END IF;
    RETURN OLD;
END;
$$;

CREATE TRIGGER attachment_cleanup_on_delete
    AFTER DELETE ON "Attachment"
    FOR EACH ROW EXECUTE FUNCTION enqueue_attachment_cleanup();
