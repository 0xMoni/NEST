// Writes web/config.js from environment variables, for hosts that build
// from the repo (Vercel). config.js is gitignored; locally you copy
// web/config.example.js instead.
//
//   NEST_SUPABASE_URL              the Project URL
//   NEST_SUPABASE_PUBLISHABLE_KEY  the publishable key (sb_publishable_…), never the secret one
//   NEST_GOOGLE_CLIENT_ID          optional, see docs/google-drive-setup.md
import { writeFileSync } from 'node:fs';

const url = (process.env.NEST_SUPABASE_URL || '').trim();
const key = (process.env.NEST_SUPABASE_PUBLISHABLE_KEY || '').trim();
const google = (process.env.NEST_GOOGLE_CLIENT_ID || '').trim();

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) {
  console.error('Set NEST_SUPABASE_URL to the Project URL, e.g. https://abcd.supabase.co');
  process.exit(1);
}
if (!key.startsWith('sb_publishable_')) {
  console.error('Set NEST_SUPABASE_PUBLISHABLE_KEY to the publishable key (sb_publishable_…). Never the secret key.');
  process.exit(1);
}

const config = { SUPABASE_URL: url.replace(/\/$/, ''), SUPABASE_PUBLISHABLE_KEY: key, GOOGLE_CLIENT_ID: google };
writeFileSync(new URL('../web/config.js', import.meta.url), 'window.NEST_CONFIG = ' + JSON.stringify(config, null, 2) + ';\n');
console.log('web/config.js written for ' + config.SUPABASE_URL);
