import { realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute } from "node:path";

export default async function removeAttachmentsFixture() {
  const directory = process.env.MAHAMM_PLAYWRIGHT_ATTACHMENTS_DIR;
  if (!directory || !isAbsolute(directory)) return;
  const target = await realpath(directory);
  if (
    dirname(target) !== (await realpath(tmpdir())) ||
    !/^mahamm-attachments-[a-z0-9]{6}$/iu.test(basename(target))
  ) {
    throw new Error(
      "Refusing to remove an unrecognized attachments fixture directory.",
    );
  }
  await rm(target, { recursive: true });
}
