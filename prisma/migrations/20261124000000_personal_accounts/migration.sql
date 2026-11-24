-- Keep existing work identities and allow invited personal accounts without an Entra ID.
ALTER TABLE "User" ALTER COLUMN "microsoftOid" DROP NOT NULL;

CREATE TABLE "PersonalInvitation" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "redeemedAt" TIMESTAMPTZ(3),
    "redeemedById" TEXT,

    CONSTRAINT "PersonalInvitation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PersonalPasskey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userHandle" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL,
    "transports" TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalPasskey_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PersonalSignInUse" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PersonalSignInUse_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PersonalInvitation_tokenHash_key" ON "PersonalInvitation"("tokenHash");
CREATE INDEX "PersonalInvitation_issuedById_createdAt_idx" ON "PersonalInvitation"("issuedById", "createdAt");
CREATE UNIQUE INDEX "PersonalPasskey_userId_key" ON "PersonalPasskey"("userId");
CREATE UNIQUE INDEX "PersonalPasskey_userHandle_key" ON "PersonalPasskey"("userHandle");
CREATE INDEX "PersonalSignInUse_expiresAt_idx" ON "PersonalSignInUse"("expiresAt");

ALTER TABLE "PersonalInvitation" ADD CONSTRAINT "PersonalInvitation_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PersonalInvitation" ADD CONSTRAINT "PersonalInvitation_redeemedById_fkey" FOREIGN KEY ("redeemedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PersonalPasskey" ADD CONSTRAINT "PersonalPasskey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
