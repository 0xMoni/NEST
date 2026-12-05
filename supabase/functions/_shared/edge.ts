// Shared Supabase client, auth check, CORS, and AI provider helper
// for all AI Quiz Edge Functions.
//
// AI keys (GROQ_API_KEY / GEMINI_API_KEY) live strictly in Supabase Edge
// Function secrets—never in web/config.js.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { extractJSON } from './quiz.mjs';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' }
  });

// New Supabase API keys come as JSON ({"default": "sb_…"}); legacy projects use JWT env vars.
function readKey(newName: string, oldName: string): string {
  try {
    const k = JSON.parse(Deno.env.get(newName) ?? '{}').default;
    if (k) return k;
  } catch { /* not JSON */ }
  return Deno.env.get(oldName) ?? '';
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const PUBLISHABLE = readKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const SECRET = readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');

export type AuthContext = {
  admin: ReturnType<typeof createClient>;
  asCaller: ReturnType<typeof createClient>;
  user: { id: string; email?: string };
  profile: { id: string; role: string; full_name: string | null };
};

export async function requireAuth(req: Request): Promise<AuthContext | Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  const jwt = auth.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json({ error: 'Sign in first.' }, 401);

  const admin = createClient(SUPABASE_URL, SECRET, { auth: { persistSession: false } });
  const { data: who, error: authErr } = await admin.auth.getUser(jwt);
  if (authErr || !who?.user) return json({ error: 'Sign in first.' }, 401);

  const { data: profile, error: profErr } = await admin
    .from('profiles')
    .select('id, role, full_name')
    .eq('id', who.user.id)
    .maybeSingle();

  if (profErr || !profile) return json({ error: 'Account profile not found.' }, 403);

  const asCaller = createClient(SUPABASE_URL, PUBLISHABLE, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false }
  });

  return { admin, asCaller, user: who.user, profile };
}

/** Page through PostgREST results (>1000 rows) without silent truncation. */
export async function selectAll<T = Record<string, unknown>>(
  build: () => { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function callAIJSON(
  systemPrompt: string,
  userPrompt: string,
  opts: { temperature?: number; maxTokens?: number } = {}
): Promise<unknown> {
  const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
  const geminiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  const temperature = opts.temperature ?? 0.35;
  const maxTokens = opts.maxTokens ?? 4096;

  if (groqKey) {
    const model = Deno.env.get('GROQ_MODEL') || 'llama-3.3-70b-versatile';
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(45000),
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        response_format: { type: 'json_object' },
        temperature,
        max_tokens: maxTokens
      })
    });

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `Groq API error (${resp.status}).`);
    }
    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    return extractJSON(content);
  }

  if (geminiKey) {
    const model = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `Gemini API error (${resp.status}).`);
    }
    const data = await resp.json();
    const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return extractJSON(content);
  }

  throw new Error('Missing GROQ_API_KEY or GEMINI_API_KEY in Edge Function secrets.');
}
