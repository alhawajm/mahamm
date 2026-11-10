import { describe, expect, test, vi } from "vitest";
import type {
  IdentityDatabase,
  SessionIdentity,
} from "../../src/server/auth/identity";
import { resolveTestPersona } from "../../src/server/auth/test-personas";

const member: SessionIdentity = {
  id: "seed-user-ali",
  email: "ali@seed.mahamm.invalid",
  nameEn: "Ali",
  nameAr: "علي",
  role: "MEMBER",
  locale: "en",
  theme: "SYSTEM",
  active: true,
};

function fixture(identity: SessionIdentity | null = member) {
  const findUnique = vi.fn().mockResolvedValue(identity);
  // The unit stub implements the only delegate method used by this boundary.
  const database = { user: { findUnique } } as unknown as IdentityDatabase;
  return { database, findUnique };
}

describe("local persona identity boundary", () => {
  test.each([
    undefined,
    null,
    1,
    {},
    "",
    "ALI",
    "seed-user-ali",
    "real-user",
    "../ali",
  ])(
    "rejects non-fixture persona %# before touching the database",
    async (persona) => {
      const { database, findUnique } = fixture();
      expect(await resolveTestPersona(database, persona)).toBeNull();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );
  test("resolves only the named fixture ID and authoritative DB profile", async () => {
    const { database, findUnique } = fixture();
    expect(await resolveTestPersona(database, "ali")).toEqual(member);
    expect(findUnique.mock.calls[0][0].where).toEqual({ id: "seed-user-ali" });
  });
  test.each([
    null,
    { ...member, active: false },
    { ...member, email: "ali@company.example" },
  ])(
    "rejects missing, inactive or non-fixture accounts %#",
    async (identity) => {
      const { database } = fixture(identity);
      expect(await resolveTestPersona(database, "ali")).toBeNull();
    },
  );
});
