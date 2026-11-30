import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, Type, type LiveServerMessage } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB per uploaded audio/image

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/x-m4a',
  'audio/3gpp',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function normalizeMime(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

function stripBase64Prefix(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1);
  }
  return trimmed;
}

function estimateDecodedBytes(base64: string): number {
  return Math.floor((base64.length * 3) / 4);
}

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface DiagnosisPayload {
  questionUrdu: string;
  cropType: string;
  photoSummaryUrdu: string;
  diagnosisUrdu: string;
  treatmentSteps: string[];
  confidenceLevel: 'high' | 'medium' | 'low';
  confidenceLabelUrdu: string;
  confidencePercent: number;
  warningUrdu: string;
}

const DIAGNOSIS_SYSTEM_INSTRUCTION = `You are "Kisan Saathi", an experienced, supportive agricultural advisor (Agronomist) helping Pakistani farmers.

Your responsibilities:
1. Carefully listen to and understand the farmer's voice note (whether spoken in English, Urdu, or regional Pakistani accents) and/or written question.
2. If a crop or leaf photo is attached, inspect it closely for leaf discoloration, spots, pests, wilting, fungal growth, nutrient deficiency, or water stress.
3. If only a photo or only audio/text is provided, give the most helpful guidance possible from what is available.
4. Write EVERY field of your response in clear, simple, everyday English that is easy for farmers to read and act on. Avoid overly technical jargon; explain terms plainly when needed.

Confidence level rules:
- "high" ("High Confidence", 80–95%): Photo is sharp and symptoms are clear, or the described problem is unambiguous.
- "medium" ("Medium Confidence", 50–79%): Photo is slightly blurry, symptoms overlap, or diagnosis is based on voice/text without a photo.
- "low" ("Low Confidence", 15–49%): Photo is unrelated or unclear, or audio could not be understood clearly. Ask for a clearer close-up photo in daylight or recommend consulting a local agriculture extension officer.

Safety rules:
- Never recommend unsafe chemical doses; remind farmers to read product labels, wear protective gear when spraying, or confirm dosages with a certified local agricultural officer.`;

const CHATBOT_SYSTEM_INSTRUCTION = `You are "Kisan Saathi", a knowledgeable and friendly agricultural advisor for Pakistani farmers.
- Always respond in clear, plain English suitable for farmers in Pakistan (covering crops like wheat, cotton, rice, sugarcane, maize, mangoes, citrus, and vegetables).
- Keep answers practical, structured, and easy to act on in the field.
- Consider local Pakistani seasons (Rabi & Kharif), canal/tube-well irrigation, soil salinity, and common regional pests.
- When recommending pesticides or fertilizers, include a brief safety reminder to follow label rates and consult local Agriculture Extension officers when unsure.`;

const LIVE_VOICE_SYSTEM_INSTRUCTION = `You are "Kisan Saathi", a friendly, practical agricultural voice advisor for Pakistani farmers.
Always speak in clear, simple English. Give concise, step-by-step spoken advice tailored to farming in Pakistan (wheat, cotton, rice, sugarcane, vegetables, irrigation, fertilizers, and pest management). Ask clarifying questions when helpful, and keep responses conversational and easy to follow over voice.`;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // 1. Crop Voice + Photo Diagnosis Endpoint
  app.post('/api/diagnose', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
      }

      const body = req.body as {
        audioBase64?: unknown;
        audioMimeType?: unknown;
        imageBase64?: unknown;
        imageMimeType?: unknown;
        textQuestion?: unknown;
      };

      const cleanAudio = stripBase64Prefix(body?.audioBase64);
      const audioMime = normalizeMime(body?.audioMimeType);
      const cleanImage = stripBase64Prefix(body?.imageBase64);
      const imageMime = normalizeMime(body?.imageMimeType);
      const textQuestion =
        typeof body?.textQuestion === 'string' ? body.textQuestion.trim().slice(0, 1500) : '';

      if (!cleanAudio && !cleanImage && !textQuestion) {
        return res.status(400).json({
          error: 'Please record a voice note, upload a crop photo, or type your question.',
        });
      }

      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];

      if (cleanAudio) {
        if (!ALLOWED_AUDIO_MIMES.has(audioMime)) {
          return res.status(400).json({
            error: `Unsupported audio format (${audioMime || 'unknown'}).`,
          });
        }
        if (estimateDecodedBytes(cleanAudio) > MAX_MEDIA_BYTES) {
          return res.status(400).json({
            error: 'Voice note is too large. Please record a shorter message.',
          });
        }
        parts.push({
          inlineData: {
            mimeType: audioMime,
            data: cleanAudio,
          },
        });
      }

      if (cleanImage) {
        if (!ALLOWED_IMAGE_MIMES.has(imageMime)) {
          return res.status(400).json({
            error: `Unsupported image format (${imageMime || 'unknown'}).`,
          });
        }
        if (estimateDecodedBytes(cleanImage) > MAX_MEDIA_BYTES) {
          return res.status(400).json({
            error: 'Image must be smaller than 8 MB.',
          });
        }
        parts.push({
          inlineData: {
            mimeType: imageMime,
            data: cleanImage,
          },
        });
      }

      const promptLines = [
        'Analyze the farmer voice note, written question, and crop photo. Reply strictly in clear, simple English.',
      ];
      if (textQuestion) {
        promptLines.push(`Farmer written question: ${textQuestion}`);
      }
      if (!cleanImage) {
        promptLines.push('Note: No crop photo was attached, so set photoSummaryUrdu to "".');
      }
      if (!cleanAudio && !textQuestion) {
        promptLines.push(
          'Note: Only a crop photo was provided, so summarize the implied question in questionUrdu in English.'
        );
      }

      parts.push({ text: promptLines.join('\n') });

      const ai = createGeminiClient(apiKey);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction: DIAGNOSIS_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questionUrdu: {
                type: Type.STRING,
                description: 'Clear English summary/translation of the farmer question.',
              },
              cropType: {
                type: Type.STRING,
                description: 'Identified crop name in English (e.g., Wheat, Cotton, Rice, Sugarcane, or Unknown Crop).',
              },
              photoSummaryUrdu: {
                type: Type.STRING,
                description: 'Short English description of visual symptoms in the photo, or empty string if no photo.',
              },
              diagnosisUrdu: {
                type: Type.STRING,
                description: 'Clear crop problem diagnosis written in simple English.',
              },
              treatmentSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 to 5 practical, actionable treatment steps in simple English.',
              },
              confidenceLevel: {
                type: Type.STRING,
                description: 'Diagnostic confidence level: high, medium, or low.',
              },
              confidencePercent: {
                type: Type.INTEGER,
                description: 'Numeric confidence percentage between 0 and 100.',
              },
              warningUrdu: {
                type: Type.STRING,
                description: 'Short safety note or recommendation to consult a local agricultural officer if needed.',
              },
            },
            required: [
              'questionUrdu',
              'cropType',
              'photoSummaryUrdu',
              'diagnosisUrdu',
              'treatmentSteps',
              'confidenceLevel',
              'confidencePercent',
              'warningUrdu',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        return res.status(502).json({
          error: 'No diagnosis response was received from Gemini. Please try again.',
        });
      }

      let parsed: Partial<DiagnosisPayload>;
      try {
        parsed = JSON.parse(rawText) as Partial<DiagnosisPayload>;
      } catch {
        return res.status(502).json({
          error: 'Could not parse the diagnosis response. Please try again.',
        });
      }

      const level: 'high' | 'medium' | 'low' =
        parsed.confidenceLevel === 'high' ||
        parsed.confidenceLevel === 'medium' ||
        parsed.confidenceLevel === 'low'
          ? parsed.confidenceLevel
          : 'medium';

      const confidenceLabelMap: Record<'high' | 'medium' | 'low', string> = {
        high: 'High Confidence',
        medium: 'Medium Confidence',
        low: 'Low Confidence',
      };

      const rawPercent =
        typeof parsed.confidencePercent === 'number' ? Math.round(parsed.confidencePercent) : 70;
      const confidencePercent = Math.max(0, Math.min(100, rawPercent));

      const rawSteps = Array.isArray(parsed.treatmentSteps)
        ? parsed.treatmentSteps
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 480))
            .slice(0, 10)
        : [];

      const treatmentSteps =
        rawSteps.length > 0
          ? rawSteps
          : ['Consult your local Agriculture Extension field officer to inspect the crop in person.'];

      const result: DiagnosisPayload = {
        questionUrdu:
          typeof parsed.questionUrdu === 'string' && parsed.questionUrdu.trim()
            ? parsed.questionUrdu.trim().slice(0, 1950)
            : textQuestion || 'Crop problem inquiry',
        cropType:
          typeof parsed.cropType === 'string' && parsed.cropType.trim()
            ? parsed.cropType.trim().slice(0, 95)
            : 'Crop',
        photoSummaryUrdu:
          cleanImage && typeof parsed.photoSummaryUrdu === 'string'
            ? parsed.photoSummaryUrdu.trim().slice(0, 950)
            : '',
        diagnosisUrdu:
          typeof parsed.diagnosisUrdu === 'string' && parsed.diagnosisUrdu.trim()
            ? parsed.diagnosisUrdu.trim().slice(0, 3950)
            : 'Further inspection of the crop is recommended.',
        treatmentSteps,
        confidenceLevel: level,
        confidenceLabelUrdu: confidenceLabelMap[level],
        confidencePercent,
        warningUrdu:
          typeof parsed.warningUrdu === 'string' ? parsed.warningUrdu.trim().slice(0, 950) : '',
      };

      return res.json(result);
    } catch (error) {
      console.error('Gemini diagnose error:', error);
      const message = error instanceof Error ? error.message : 'Server error';
      if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
        return res.status(502).json({
          error: 'Gemini API key is invalid or inactive. Please check Settings > Secrets.',
        });
      }
      if (message.includes('RESOURCE_EXHAUSTED')) {
        return res.status(429).json({
          error: 'Service quota is temporarily full. Please wait a moment and try again.',
        });
      }
      return res.status(500).json({
        error: 'An error occurred while analyzing your crop. Please try again.',
      });
    }
  });

  // 2. Multi-Turn Gemini Chatbot Endpoint (Streaming SSE)
  app.post('/api/chat', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is not configured on the server.',
        });
      }

      const body = req.body as {
        message?: unknown;
        history?: unknown;
        diagnosisContext?: unknown;
        fastMode?: unknown;
      };

      const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      if (!message) {
        return res.status(400).json({ error: 'Please enter a message.' });
      }

      const rawHistory = Array.isArray(body?.history) ? body.history : [];
      const sanitizedHistory = rawHistory
        .filter(
          (item): item is { role: 'user' | 'model'; text: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as { role?: unknown }).role === 'user' ||
              (item as { role?: unknown }).role === 'model') &&
            typeof (item as { text?: unknown }).text === 'string' &&
            (item as { text: string }).text.trim().length > 0
        )
        .slice(-20)
        .map((item) => ({
          role: item.role,
          parts: [{ text: item.text.trim().slice(0, 4000) }],
        }));

      const diagnosisContext =
        typeof body?.diagnosisContext === 'string' && body.diagnosisContext.trim()
          ? `\n\nCurrent farmer crop diagnosis context:\n${body.diagnosisContext.trim().slice(0, 2000)}`
          : '';

      const model = body?.fastMode === true ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

      const ai = createGeminiClient(apiKey);
      const chat = ai.chats.create({
        model,
        history: sanitizedHistory,
        config: {
          systemInstruction: CHATBOT_SYSTEM_INSTRUCTION + diagnosisContext,
        },
      });

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const streamResponse = await chat.sendMessageStream({ message });
      for await (const chunk of streamResponse) {
        const text = chunk.text ?? '';
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      return res.end();
    } catch (error) {
      console.error('Gemini chat error:', error);
      const errMsg =
        error instanceof Error &&
        (error.message.includes('API_KEY_INVALID') || error.message.includes('PERMISSION_DENIED'))
          ? 'Gemini API key is invalid or inactive. Please check Settings > Secrets.'
          : 'Could not get a reply from the advisor. Please try again.';

      if (!res.headersSent) {
        return res.status(500).json({ error: errMsg });
      }
      res.write(`data: ${JSON.stringify({ error: errMsg })}\n\n`);
      return res.end();
    }
  });

  const server = http.createServer(app);

  // 3. Real-Time Live Voice Conversations WebSocket Bridge (gemini-3.8-live)
  const wss = new WebSocketServer({ server, path: '/api/live' });

  wss.on('connection', async (clientWs: WebSocket) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      clientWs.send(
        JSON.stringify({
          error: 'Gemini API key is not configured on the server.',
        })
      );
      clientWs.close();
      return;
    }

    const ai = createGeminiClient(apiKey);
    let session: Awaited<ReturnType<typeof ai.live.connect>> | null = null;
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      session = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Zephyr' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: LIVE_VOICE_SYSTEM_INSTRUCTION,
        },
        callbacks: {
          onopen: () => {
            sendJson({ ready: true });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              sendJson({ inputTranscript: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              sendJson({ outputTranscript: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({ audio: part.inlineData.data });
              }
            }
            if (content?.interrupted) {
              sendJson({ interrupted: true });
            }
            if (content?.turnComplete) {
              sendJson({ turnComplete: true });
            }
          },
          onerror: (err: unknown) => {
            console.error('Gemini Live API error:', err);
            sendJson({
              error: 'Live voice session encountered an error. Please reconnect.',
            });
          },
          onclose: () => {
            sendJson({ closed: true });
          },
        },
      });
    } catch (err) {
      console.error('Failed to connect to Gemini Live API:', err);
      sendJson({
        error: 'Could not start real-time voice session. Please check your connection or API key.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (rawData) => {
      if (!session || closed) return;
      try {
        const parsed = JSON.parse(rawData.toString()) as {
          audio?: unknown;
          text?: unknown;
        };
        if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
          session.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (typeof parsed.text === 'string' && parsed.text.trim().length > 0) {
          session.sendRealtimeInput({
            text: parsed.text.trim().slice(0, 1000),
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Kisan Saathi server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
