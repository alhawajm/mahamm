CREATE TABLE "UserProfilePhoto" (
    "userId" TEXT NOT NULL,
    "photo" BYTEA,
    "checkedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserProfilePhoto_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserProfilePhoto_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
