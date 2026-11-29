export interface SupabaseOtpResponse {
  Status?: string;
  Details?: string;
}

export const SUPABASE_OTP_EDGE_URL =
  (typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_SUPABASE_OTP_FUNCTION_URL === 'string' &&
    import.meta.env.VITE_SUPABASE_OTP_FUNCTION_URL.trim()) ||
  'https://hpcjpczhqjsmyjuexzq.supabase.co/functions/v1/bright-endpoint';

async function callSupabaseOtpEdge(payload: Record<string, string>): Promise<{ status: string; details: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(SUPABASE_OTP_EDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    const details = typeof parsed.Details === 'string' ? parsed.Details.trim() : '';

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
