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

export function getCachedTtsUrl(text: string): string | null {
  const key = text.trim();
  return clientTtsAudioCache.get(key) ?? null;
}

export async function fetchOrGetCachedTtsUrl(text: string): Promise<{
  objectUrl: string;
  cached: boolean;
}> {
  const key = text.trim();
  if (!key) {
    throw new Error('سننے کے لیے کوئی اردو متن موجود نہیں ہے۔');
  }

  const existing = clientTtsAudioCache.get(key);
  if (existing) {
    // Refresh LRU order
    clientTtsAudioCache.delete(key);
    clientTtsAudioCache.set(key, existing);
    return { objectUrl: existing, cached: true };
  }

  const response = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: key }),
  });

  const data = (await response.json()) as {
    audioBase64?: string;
    mimeType?: string;
    cached?: boolean;
    error?: string;
  };

  if (!response.ok || !data.audioBase64) {
    throw new Error(data.error || 'اردو آواز تیار نہیں ہو سکی۔ براہ کرم دوبارہ کوشش کریں۔');
  }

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
