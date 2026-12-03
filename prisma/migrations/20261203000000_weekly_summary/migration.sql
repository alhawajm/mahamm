CREATE TABLE "WeeklySummary" (
    "weekStart" DATE NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "WeeklySummary_pkey" PRIMARY KEY ("weekStart")
);
