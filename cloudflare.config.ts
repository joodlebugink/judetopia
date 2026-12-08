import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  // scragz account (owns the judetopia.com zone)
  accountId: "5af20bc0e5d9af83c1b9c52cfbb70667",
  worker: {
    name: "judetopia",
    compatibilityDate: "2026-11-17",
    domains: ["judetopia.com", "www.judetopia.com"],
    // The site is static files in public/. This script only runs for requests that don't
    // match a file: the Guestbook's /api/guestbook… and 404s.
    entrypoint: "./src/worker.js",
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
    },
    env: {
      // The site's database, judetopia-db, shared by every feature (tables are prefixed: guestbook_…, admin_…).
      // It was made in the Cloudflare dashboard, so it's pinned by id rather than created on deploy.
      // The /admin/ password is a secret, ADMIN_PASSWORD (shared by any future admin tools), set in the Cloudflare dashboard
      // (locally, in .dev.vars).
      DB: bindings.d1({ id: "fafdb1d4-09ec-43ef-9895-2e063029a20b" }),
    },
    observability: {
      enabled: true,
    },
  },
});
