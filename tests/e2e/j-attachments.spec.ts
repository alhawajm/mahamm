import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import {
  attachmentActorHeader,
  attachmentByteLimit,
  attachmentFileNameHeader,
  attachmentFileSchema,
  attachmentUploadIdHeader,
} from "../../src/lib/attachments";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("Task attachment browser journey");
const { ali, mohamed } = SEED_IDS.users;
let preferences: Pick<User, "locale" | "theme"> | undefined;

test.beforeAll(async () => {
  await seedDatabase(database);
  preferences = await database.user.findUniqueOrThrow({
    where: { id: ali },
    select: { locale: true, theme: true },
  });
});

test.afterAll(async () => {
  try {
    if (preferences)
      await database.user.update({ where: { id: ali }, data: preferences });
  } finally {
    await database.$disconnect();
  }
});

async function makeSharedTask(id: string, title: string) {
  await database.task.create({
    data: {
      id,
      title,
      ownerId: mohamed,
      creatorId: mohamed,
      requesterId: mohamed,
      dueDate: calendarDateToStorage("2026-10-29"),
      acceptance: "ACCEPTED",
    },
  });
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: add, preview, download, and remove files on a shared task`, async ({
    browser,
    baseURL,
  }) => {
    const copy = (locale === "en" ? en : ar).TaskDetail.attachments;
    const task = randomUUID();
    const imageName = locale === "ar" ? "تصوّر القاعة.png" : "Venue sketch.png";
    const noteName = locale === "ar" ? "ملاحظات.txt" : "Notes.txt";
    const image = await sharp({
      create: { width: 24, height: 16, channels: 3, background: "#7458AC" },
    })
      .png()
      .toBuffer();
    const context = await browser.newContext({
      baseURL,
      viewport:
        locale === "en"
          ? { width: 1440, height: 900 }
          : { width: 375, height: 844 },
      hasTouch: locale === "ar",
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    const path = `/api/tasks/${task}/attachments`;
    try {
      await database.user.update({
        where: { id: ali },
        data: { locale, theme: locale === "en" ? "LIGHT" : "DARK" },
      });
      await makeSharedTask(task, "Check the venue layout · راجع توزيع القاعة");
      await signInTaskPersona(context.request, "ali");
      const page = await context.newPage();
      const reading = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === path &&
          response.request().method() === "GET",
        { timeout: 30_000 },
      );
      await page.goto(`/tasks/${task}`);
      expect((await reading).status()).toBe(200);
      const region = page.getByRole("region", {
        name: copy.title,
        exact: true,
      });
      await expect(
        region.getByRole("button", { name: copy.add, exact: true }),
      ).toBeVisible();
      const input = region.locator('input[type="file"]');
      const first = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === path &&
          response.request().method() === "POST",
      );
      await input.setInputFiles({
        name: imageName,
        mimeType: "image/png",
        buffer: image,
      });
      const saved = await first;
      expect(saved.status()).toBe(201);
      const attachment = attachmentFileSchema.parse(await saved.json());
      expect(attachment).toMatchObject({
        fileName: imageName,
        hasThumbnail: true,
        canRemove: true,
      });
      const thumbnail = region.locator("[data-attachment-thumbnail]");
      await expect(thumbnail).toBeVisible();
      await expect
        .poll(() =>
          thumbnail.evaluate(
            (element: HTMLImageElement) => element.naturalWidth,
          ),
        )
        .toBe(24);

      const link = region.getByRole("link", {
        name: copy.download.replace("{fileName}", imageName),
        exact: true,
      });
      const downloading = page.waitForEvent("download");
      await link.click();
      const downloaded = await downloading;
      expect(downloaded.suggestedFilename()).toBe(imageName);
      const local = await downloaded.path();
      if (!local) throw new Error("Expected the downloaded attachment file.");
      expect(await readFile(local)).toEqual(image);

      await input.setInputFiles({
        name: noteName,
        mimeType: "text/plain",
        buffer: Buffer.from("Meeting notes"),
      });
      await expect(
        region.getByRole("link", {
          name: copy.download.replace("{fileName}", noteName),
          exact: true,
        }),
      ).toBeVisible();
      await region
        .getByRole("button", {
          name: copy.more.replace("{fileName}", noteName),
          exact: true,
        })
        .click();
      await page
        .getByRole("menuitem", { name: copy.remove, exact: true })
        .click();
      await expect(
        region.getByRole("link", {
          name: copy.download.replace("{fileName}", noteName),
          exact: true,
        }),
      ).toHaveCount(0);
      await expect
        .poll(() => database.attachment.count({ where: { taskId: task } }))
        .toBe(1);

      const signed = await context.request.get(
        `${path}/${attachment.id}/download`,
        { maxRedirects: 0 },
      );
      expect(signed.status()).toBe(307);
      const ticket = signed.headers().location;
      expect(ticket).toMatch(/^\/api\/.+\?ticket=/u);
      await database.task.update({
        where: { id: task },
        data: { isPrivate: true },
      });
      const revoked = await context.request.get(ticket);
      expect(revoked.status()).toBe(404);
      expect(revoked.headers()["cache-control"]).toContain("no-store");
    } finally {
      try {
        await context.close();
      } finally {
        await database.task.deleteMany({ where: { id: task } });
      }
    }
  });
}

test("the authenticated upload route accepts exactly 25 MB and rejects one byte more", async ({
  context,
}) => {
  const task = randomUUID();
  const path = `/api/tasks/${task}/attachments`;
  try {
    await makeSharedTask(task, "Check file size boundaries");
    await signInTaskPersona(context.request, "ali");
    const headers = {
      Origin: fixtureOrigin,
      "Content-Type": "application/octet-stream",
      [attachmentActorHeader]: ali,
      [attachmentFileNameHeader]: "boundary.txt",
    };
    const body = Buffer.alloc(attachmentByteLimit, 42);
    const atLimit = await context.request.post(path, {
      headers: { ...headers, [attachmentUploadIdHeader]: randomUUID() },
      data: body,
    });
    expect(atLimit.status()).toBe(201);
    expect(attachmentFileSchema.parse(await atLimit.json()).size).toBe(
      attachmentByteLimit,
    );
    const tooLarge = await context.request.post(path, {
      headers: { ...headers, [attachmentUploadIdHeader]: randomUUID() },
      data: Buffer.alloc(attachmentByteLimit + 1),
    });
    expect(tooLarge.status()).toBe(413);
    expect(await database.attachment.count({ where: { taskId: task } })).toBe(
      1,
    );
  } finally {
    await database.task.deleteMany({ where: { id: task } });
  }
});
