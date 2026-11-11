import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SessionIdentity } from "../../src/server/auth/identity";
import { OnboardingError } from "../../src/server/services/onboarding";
import {
  getEntryContext,
  requireCompletedEntry,
} from "../../src/server/entry-context";

const dependencies = vi.hoisted(() => ({
  cookies: vi.fn(),
  getActor: vi.fn(),
  getOwnOnboarding: vi.fn(),
  readShellData: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: dependencies.cookies }));
vi.mock("next/navigation", () => ({ redirect: dependencies.redirect }));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/onboarding", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../src/server/services/onboarding")
  >()),
  getOwnOnboarding: dependencies.getOwnOnboarding,
}));
vi.mock("../../src/server/services/shell", () => ({
  readShellData: dependencies.readShellData,
}));
const actor: SessionIdentity = {
  id: "entry-self",
  role: "MEMBER",
  active: true,
  email: "entry@example.invalid",
  nameEn: "Entry",
  nameAr: null,
  locale: "en",
  theme: "SYSTEM",
};
const marker = new Date("2026-10-28T07:00:00.000Z");
const shell = { pendingInboxCount: 2, pinnedProjects: [] };
const anonymous = { actor: null, onboardedAt: null, shell: null };
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "unit-entry-secret");
  dependencies.cookies
    .mockReset()
    .mockResolvedValue({ getAll: () => [{ name: "authjs.session-token" }] });
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.getOwnOnboarding
    .mockReset()
    .mockResolvedValue({ onboardedAt: marker });
  dependencies.readShellData.mockReset().mockResolvedValue(shell);
  dependencies.redirect.mockClear();
});
afterEach(() => vi.unstubAllEnvs());
describe("request entry context", () => {
  test("the page guard redirects anonymous users without fetching staff data", async () => {
    dependencies.cookies.mockResolvedValue({ getAll: () => [] });
    await expect(requireCompletedEntry()).rejects.toThrow("redirect:/sign-in");
    expect(dependencies.readShellData).not.toHaveBeenCalled();
  });
  test("the page guard sends unfinished users to Welcome without task reads", async () => {
    dependencies.getOwnOnboarding.mockResolvedValue({ onboardedAt: null });
    await expect(requireCompletedEntry()).rejects.toThrow("redirect:/welcome");
    expect(dependencies.readShellData).not.toHaveBeenCalled();
  });
  test("the completed page guard supplies the current actor and shell", async () => {
    expect(await requireCompletedEntry()).toEqual({
      actor,
      onboardedAt: marker,
      shell,
    });
    expect(dependencies.redirect).not.toHaveBeenCalled();
  });
  test("an inconsistent completed shell fails closed", async () => {
    dependencies.readShellData.mockResolvedValue(null);
    await expect(requireCompletedEntry()).rejects.toThrow(
      "Completed entry requires a shell summary.",
    );
  });
  test.each([
    { names: [] },
    { names: [{ name: "unrelated" }] },
    { names: [{ name: "authjs.session-token-forged" }] },
  ])(
    "anonymous cookie names never initialize auth or query shell %#",
    async ({ names }) => {
      dependencies.cookies.mockResolvedValue({ getAll: () => names });
      expect(await getEntryContext()).toEqual(anonymous);
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.readShellData).not.toHaveBeenCalled();
    },
  );
  test("anonymous builds need no auth secret or database", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    expect(await getEntryContext()).toEqual(anonymous);
    expect(dependencies.getActor).not.toHaveBeenCalled();
  });
  test.each([
    "authjs.session-token",
    "__Secure-authjs.session-token",
    "authjs.session-token.0",
    "__Secure-authjs.session-token.1",
  ])(
    "recognizes valid auth cookie shape %s but trusts only the fresh actor",
    async (name) => {
      dependencies.cookies.mockResolvedValue({ getAll: () => [{ name }] });
      expect(await getEntryContext()).toEqual({
        actor,
        onboardedAt: marker,
        shell,
      });
      expect(dependencies.getOwnOnboarding).toHaveBeenCalledWith({}, actor);
      expect(dependencies.readShellData).toHaveBeenCalledWith({}, actor);
    },
  );
  test("an invalid or deactivated session receives no state reads", async () => {
    dependencies.getActor.mockResolvedValue(null);
    expect(await getEntryContext()).toEqual(anonymous);
    expect(dependencies.getOwnOnboarding).not.toHaveBeenCalled();
    expect(dependencies.readShellData).not.toHaveBeenCalled();
  });
  test("unfinished Welcome never queries tasks or project pins", async () => {
    dependencies.getOwnOnboarding.mockResolvedValue({ onboardedAt: null });
    expect(await getEntryContext()).toEqual({
      actor,
      onboardedAt: null,
      shell: null,
    });
    expect(dependencies.readShellData).not.toHaveBeenCalled();
  });
  test("a disappearing active profile fails closed before shell reads", async () => {
    dependencies.getOwnOnboarding.mockRejectedValue(
      new OnboardingError("CONFLICT"),
    );
    expect(await getEntryContext()).toEqual(anonymous);
    expect(dependencies.readShellData).not.toHaveBeenCalled();
  });
  test("database failures surface as errors instead of a false anonymous session", async () => {
    const error = new Error("unavailable");
    dependencies.getOwnOnboarding.mockRejectedValue(error);
    await expect(getEntryContext()).rejects.toBe(error);
  });
});
