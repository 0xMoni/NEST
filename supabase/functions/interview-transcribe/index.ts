// interview-transcribe: Authenticated audio transcription via Groq whisper-large-v3-turbo.
// Receives multipart FormData audio blob recorded by MediaRecorder in the browser,
// keeps GROQ_API_KEY strictly on the server, and returns clean transcript + duration.

import { CORS, json, requireAuth } from '../_shared/edge.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (ctx.profile.role !== 'student') {
    return json({ error: 'Audio transcription is only available for student interviews.' }, 403);
  }

  const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
  if (!groqKey) {
    return json({ error: 'Audio service not configured (missing GROQ_API_KEY). Use typing fallback.' }, 503);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'Send multipart form-data containing audio file.' }, 400);
  }

  const file = form.get('file');
  if (!(file instanceof File) || file.size < 200) {
    return json({ error: 'No audible audio recorded. Please speak clearly or type your answer.' }, 400);
  }
  if (file.size > 12 * 1024 * 1024) {
    return json({ error: 'Audio clip exceeds 12 MB limit.' }, 400);
  }

  const groqForm = new FormData();
  groqForm.append('file', file, file.name || 'answer.webm');
  groqForm.append('model', 'whisper-large-v3-turbo');
  groqForm.append('language', 'en');
  groqForm.append('response_format', 'verbose_json');

  try {
    const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      signal: AbortSignal.timeout(35000),
      headers: { Authorization: `Bearer ${groqKey}` },
      body: groqForm
    });

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      return json(
        { error: errBody?.error?.message || `Transcription failed (${resp.status}). Use typing fallback.` },
        resp.status === 429 ? 429 : 500
      );
    }

    const data = await resp.json();
    const transcript = String(data?.text ?? '').trim();
    const duration = Math.round(Number(data?.duration || 0));
    return json({ transcript, duration_sec: duration });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
