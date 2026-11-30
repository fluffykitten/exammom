import { defineConfig } from "cf/config";

const isDfw = process.env.CF_TARGET === "dfw";

export default defineConfig({
  accountId: isDfw
    ? "5813f218c115223a08dccbd58f151333"
    : "a8f8d6edb9141e38f4a7c37304ba846b",
  worker: {
    name: "mom",
    compatibilityDate: "2026-11-20",
    workersDev: true,
    ...(isDfw ? { domains: ["mom.dfw.my.id"] } : {}),
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
    },
    observability: {
      enabled: true,
    },
  },
});
