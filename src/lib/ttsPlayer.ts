const clientTtsAudioCache = new Map<string, string>();
const MAX_CLIENT_CACHE = 30;

function base64ToWavObjectUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getCachedTtsUrl(text: string): string | null {
  const key = text.trim();
  return clientTtsAudioCache.get(key) ?? null;
}

export async function fetchOrGetCachedTtsUrl(
  text: string,
  onStatus?: (message: string, messageUrdu: string) => void
): Promise<{
  objectUrl: string;
  cached: boolean;
}> {
  const key = text.trim();
  if (!key) {
    throw new Error('سننے کے لیے کوئی متن موجود نہیں ہے۔');
  }

  const existing = clientTtsAudioCache.get(key);
  if (existing) {
    // Refresh LRU order
    clientTtsAudioCache.delete(key);
    clientTtsAudioCache.set(key, existing);
    return { objectUrl: existing, cached: true };
  }

  const delays = [1000, 2000];
  let lastError = 'آواز تیار نہیں ہو سکی۔ براہ کرم دوبارہ کوشش کریں۔';

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: key }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      audioBase64?: string;
      mimeType?: string;
      cached?: boolean;
      error?: string;
    };

    if (response.ok && data.audioBase64) {
      const objectUrl = base64ToWavObjectUrl(data.audioBase64, data.mimeType || 'audio/wav');
      clientTtsAudioCache.set(key, objectUrl);

      if (clientTtsAudioCache.size > MAX_CLIENT_CACHE) {
        const oldest = clientTtsAudioCache.entries().next().value;
        if (oldest) {
          const [oldKey, oldUrl] = oldest;
          clientTtsAudioCache.delete(oldKey);
          URL.revokeObjectURL(oldUrl);
        }
      }

      return { objectUrl, cached: Boolean(data.cached) };
    }

    lastError = data.error || lastError;
    const isBusy = response.status === 429 || response.status === 503;
    if (!isBusy || attempt >= delays.length) {
      throw new Error(lastError);
    }

    onStatus?.(
      'The server is busy, retrying...',
      'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...'
    );
    await sleepMs(delays[attempt]);
  }

  throw new Error(lastError);
}
