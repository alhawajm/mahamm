import { describe, expect, it } from "vitest";
import { problemReportMailto } from "../../src/server/services/problem-reports";

describe("problem report recipient", () => {
  it("uses the single Raedat work mailbox and encodes its local part", () => {
    expect(
      problemReportMailto([
        "personal@example.com",
        " admin+pilot@raedat.online ",
      ]),
    ).toBe("mailto:admin%2Bpilot@raedat.online");
  });

  it.each([
    [],
    ["person@example.com"],
    ["person@raedat.online?bcc=attacker@example.com"],
    ["person%0abcc@raedat.online"],
    ["first@raedat.online", "second@raedat.bh"],
  ])("omits an unavailable or ambiguous report recipient", (...emails) => {
    expect(problemReportMailto(emails)).toBeNull();
  });
});
