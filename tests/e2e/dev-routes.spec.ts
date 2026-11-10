import { expect, test } from "@playwright/test";

for (const locale of ["en", "ar"]) {
  test(`${locale}: development galleries are absent in production`, async ({
    request,
  }) => {
    for (const route of ["/dev/components", "/dev/preview"]) {
      const response = await request.get(route, {
        headers: { "Accept-Language": locale },
      });
      expect(response.status()).toBe(404);
      expect(await response.text()).not.toContain("sampleTitle");
    }
  });
}
