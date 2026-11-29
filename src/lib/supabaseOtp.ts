export interface SupabaseOtpResponse {
  Status?: string;
  Details?: string;
  message?: string;
  error?: string;
  msg?: string;
  code?: string;
}

const DEFAULT_SUPABASE_OTP_EDGE_URL =
  'https://hpcjpczhqjsmygjuexzq.supabase.co/functions/v1/hyper-function';

export const SUPABASE_OTP_EDGE_URL = (() => {
  const raw =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_SUPABASE_OTP_FUNCTION_URL === 'string'
      ? import.meta.env.VITE_SUPABASE_OTP_FUNCTION_URL.trim().replace(/^["']|["']$/g, '')
      : '';
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && parsed.pathname.includes('/functions/v1/')) {
        return parsed.toString();
      }
    } catch {
      // ignore invalid env override
    }
  }
  return DEFAULT_SUPABASE_OTP_EDGE_URL;
})();

const SUPABASE_PUBLIC_KEY = (() => {
  const candidates =
    typeof import.meta !== 'undefined' && import.meta.env
      ? [
          import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          import.meta.env.VITE_SUPABASE_ANON_KEY,
        ]
      : [];
  const cleaned = candidates
    .map((v) => (typeof v === 'string' ? v.trim().replace(/^["']|["']$/g, '') : ''))
    .filter(Boolean);
  return cleaned.find((k) => k.startsWith('sb_publishable_')) || cleaned[0] || '';
})();

async function callSupabaseOtpEdge(payload: Record<string, string>): Promise<{ status: string; details: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (SUPABASE_PUBLIC_KEY) {
      headers.apikey = SUPABASE_PUBLIC_KEY;
      if (SUPABASE_PUBLIC_KEY.startsWith('eyJ')) {
        headers.Authorization = `Bearer ${SUPABASE_PUBLIC_KEY}`;
      }
    }

    const response = await fetch(SUPABASE_OTP_EDGE_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: SupabaseOtpResponse = {};
    try {
      parsed = JSON.parse(rawText) as SupabaseOtpResponse;
    } catch {
      throw new Error(
        `OTP service returned an invalid response (HTTP ${response.status}). Check your Supabase Edge Function URL.`
      );
    }

    const status = typeof parsed.Status === 'string' ? parsed.Status : '';
    const details =
      (typeof parsed.Details === 'string' && parsed.Details.trim()) ||
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.error === 'string' && parsed.error.trim()) ||
      (typeof parsed.msg === 'string' && parsed.msg.trim()) ||
      '';

    if (!response.ok || status !== 'Success') {
      throw new Error(details || `OTP request failed (${response.status}).`);
    }

    return { status, details };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('OTP request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendOtpViaSupabase(phone: string): Promise<{ sessionId: string }> {
  const { details } = await callSupabaseOtpEdge({
    action: 'send',
    phone,
  });
  if (!details) {
    throw new Error('OTP service did not return a session ID.');
  }
  return { sessionId: details };
}

export async function verifyOtpViaSupabase(sessionId: string, otp: string): Promise<void> {
  await callSupabaseOtpEdge({
    action: 'verify',
    sessionId,
    otp,
  });
}
