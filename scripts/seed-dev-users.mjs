/**
 * Creates one invented account per role (see docs/accounts.md), for a fresh dev project only.
 *
 * Uses the admin API, which needs the service role key — so this runs on your
 * machine only, never in the app. Safe to re-run: existing users are skipped.
 *
 *   node scripts/seed-dev-users.mjs
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

// Minimal .env.local reader, so this needs no extra dependency.
for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL; // older .env.local files use the second name
const serviceKey = process.env.SUPABASE_SECRET_KEY;
// Dev accounts live on a real college domain so they pass the same check a
// student does. The dev. prefix keeps them obviously distinct from anyone real.
const domain = process.argv[2] ?? "eastpoint.ac.in";

if (!url || !serviceKey) {
  console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

const users = [
  { email: `dev.student@${domain}`, full_name: "Aarav Sharma", role: "student", usn: "23AD014" },
  { email: `dev.faculty@${domain}`, full_name: "Dr. Meera Rao", role: "faculty", usn: null },
  { email: `dev.admin@${domain}`, full_name: "NEST Admin", role: "admin", usn: null },
  { email: `dev.hod@${domain}`, full_name: "NEST HOD", role: "hod", usn: null },
];

// Short on purpose: these are throwaway dev logins typed dozens of times a day.
// Real student accounts must never use this — see docs/accounts.md.
const PASSWORD = process.env.SEED_PASSWORD ?? "123456";

for (const u of users) {
  const { error } = await admin.auth.admin.createUser({
    email: u.email,
    password: PASSWORD,
    email_confirm: true, // these addresses can't receive mail, so confirm them here
    // app_metadata is what the database trusts for role and USN: only the secret key can set it.
    user_metadata: { full_name: u.full_name }, app_metadata: { role: u.role, usn: u.usn },
  });

  if (error) {
    const exists = /already/i.test(error.message);
    console.log(`${exists ? "·" : "✗"} ${u.email.padEnd(24)} ${exists ? "already exists" : error.message}`);
  } else {
    console.log(`✓ ${u.email.padEnd(24)} created as ${u.role}`);
  }
}

console.log(`\nPassword for all three: ${PASSWORD}`);
