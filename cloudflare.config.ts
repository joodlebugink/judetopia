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
      // Guestbook notes. With no id, the database is created on the first deploy.
      // The admin password is a secret, GUESTBOOK_PASSWORD, set in the Cloudflare dashboard
      // (locally, in .dev.vars).
      GUESTBOOK_DB: bindings.d1({ name: "judetopia-guestbook" }),
    },
    observability: {
      enabled: true,
    },
  },
});
