import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  streamAdvisorChatAgent,
  type ChatTurnInput,
  type PreferredLanguage,
} from './server/agents/advisorChat.ts';
import { AgentValidationError } from './server/agents/cropDoctor.ts';
import { runFieldConditionsAgent } from './server/agents/fieldConditions.ts';
import { isRateLimitOrBusyError } from './server/agents/geminiClient.ts';
import { connectLiveVoiceAgent } from './server/agents/liveVoice.ts';
import { runMarketAgent } from './server/agents/marketAgent.ts';
import { runKisanOrchestrator } from './server/agents/orchestrator.ts';
import { runTtsAgent } from './server/agents/ttsAgent.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function mapFriendlyGeminiError(error: unknown, fallback: string): { status: number; message: string } {
  if (error instanceof AgentValidationError) {
    return { status: error.statusCode, message: error.message };
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 502,
      message: 'Gemini API key is invalid or inactive. Please check Settings > Secrets.',
    };
  }
  if (isRateLimitOrBusyError(error)) {
    const status = raw.includes('503') || raw.toUpperCase().includes('UNAVAILABLE') ? 503 : 429;
    return {
      status,
      message: 'The server is temporarily busy. Please try again in a moment.',
    };
  }
  if (raw.includes('NOT_FOUND')) {
    return {
      status: 502,
      message: 'Configured Gemini model was unavailable. Please try again.',
    };
  }
  return { status: 500, message: fallback };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // 1. Orchestrated Multi-Agent Endpoint (transcriber -> router -> specialists -> advisor -> checker)
  app.post('/api/diagnose', async (req, res) => {
    const wantsStream =
      req.headers.accept?.includes('text/event-stream') ||
      req.headers['x-progress-stream'] === '1';

    const sendSse = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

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
        lat?: unknown;
        lon?: unknown;
        locationLabel?: unknown;
      };

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
      }

      const result = await runKisanOrchestrator({
        apiKey,
        audioBase64: body?.audioBase64,
        audioMimeType: body?.audioMimeType,
        imageBase64: body?.imageBase64,
        imageMimeType: body?.imageMimeType,
        textQuestion: body?.textQuestion,
        lat: body?.lat,
        lon: body?.lon,
        locationLabel: body?.locationLabel,
        onStatus: wantsStream
          ? (message, messageUrdu) => {
              sendSse({ type: 'status', message, messageUrdu });
            }
          : undefined,
      });

      if (wantsStream) {
        sendSse({ type: 'result', data: result });
        return res.end();
      }
      return res.json(result);
    } catch (error) {
      console.error('diagnose orchestrator error:', error);
      const mapped = mapFriendlyGeminiError(
        error,
        'An error occurred while analyzing your crop. Please try again.'
      );
      if (wantsStream && res.headersSent) {
        sendSse({ type: 'error', status: mapped.status, error: mapped.message });
        return res.end();
      }
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2. advisorChat Agent Endpoint (SSE Streaming)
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
        preferredLanguage?: unknown;
      };

      const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      if (!message) {
        return res.status(400).json({ error: 'Please enter a message.' });
      }

      const rawHistory = Array.isArray(body?.history) ? body.history : [];
      const history: ChatTurnInput[] = rawHistory
        .filter(
          (item): item is ChatTurnInput =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as { role?: unknown }).role === 'user' ||
              (item as { role?: unknown }).role === 'model') &&
            typeof (item as { text?: unknown }).text === 'string' &&
            (item as { text: string }).text.trim().length > 0
        )
        .slice(-20);

      const diagnosisContext =
        typeof body?.diagnosisContext === 'string' ? body.diagnosisContext : '';
      const preferredLanguage: PreferredLanguage =
        body?.preferredLanguage === 'en' || body?.preferredLanguage === 'ur'
          ? body.preferredLanguage
          : 'both';

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      await streamAdvisorChatAgent(
        {
          apiKey,
          message,
          history,
          diagnosisContext,
          fastMode: body?.fastMode === true,
          preferredLanguage,
        },
        (text) => {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        },
        (statusMessage, statusUrdu) => {
          res.write(`data: ${JSON.stringify({ status: statusMessage, statusUrdu })}\n\n`);
        }
      );

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      return res.end();
    } catch (error) {
      console.error('advisorChat agent error:', error);
      const mapped = mapFriendlyGeminiError(
        error,
        'Could not get a reply from the advisor. Please try again.'
      );
      if (!res.headersSent) {
        return res.status(mapped.status).json({ error: mapped.message });
      }
      res.write(`data: ${JSON.stringify({ error: mapped.message })}\n\n`);
      return res.end();
    }
  });

  // 3. fieldConditions Agent Endpoint (Open-Meteo + Deterministic Spray/Irrigation Advisory, 0 Gemini calls)
  app.get('/api/field-conditions', async (req, res) => {
    try {
      const result = await runFieldConditionsAgent({
        lat: req.query.lat,
        lon: req.query.lon,
        label: req.query.label,
      });
      return res.json(result);
    } catch (error) {
      console.error('fieldConditions agent error:', error);
      return res.status(502).json({
        error: 'Could not load field weather conditions. Please try again.',
      });
    }
  });

  // 4. marketAgent Endpoint (/data/prices.json + Template Summary, 0 Gemini calls)
  app.get('/api/market-prices', async (_req, res) => {
    try {
      const result = await runMarketAgent();
      return res.json(result);
    } catch (error) {
      console.error('marketAgent error:', error);
      return res.status(500).json({
        error: 'Could not load crop market prices.',
      });
    }
  });

  // 5. Text-to-Speech Endpoint (cached WAV audio via gemini-3.8-flash-lite-tts)
  app.post('/api/tts', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is not configured on the server.',
        });
      }

      const body = req.body as { text?: unknown };
      const result = await runTtsAgent({
        apiKey,
        text: body?.text,
      });

      return res.json(result);
    } catch (error) {
      console.error('ttsAgent error:', error);
      const mapped = mapFriendlyGeminiError(
        error,
        'Could not generate voice audio. Please try again.'
      );
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  const server = http.createServer(app);

  // Live Voice Agent WebSocket Bridge (noServer so we never interfere with Vite client WebSocket upgrades)
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', async (clientWs: WebSocket) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      clientWs.send(JSON.stringify({ error: 'Gemini API key is not configured on the server.' }));
      clientWs.close();
      return;
    }

    let closed = false;
    let session: Awaited<ReturnType<typeof connectLiveVoiceAgent>> | null = null;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      session = await connectLiveVoiceAgent(apiKey, {
        onOpen: () => sendJson({ ready: true }),
        onAudio: (audio) => sendJson({ audio }),
        onInputTranscript: (inputTranscript) => sendJson({ inputTranscript }),
        onOutputTranscript: (outputTranscript) => sendJson({ outputTranscript }),
        onInterrupted: () => sendJson({ interrupted: true }),
        onTurnComplete: () => sendJson({ turnComplete: true }),
        onError: (err) => {
          console.error('liveVoice agent error:', err);
          sendJson({ error: 'Live voice session encountered an error. Please reconnect.' });
        },
        onClose: () => sendJson({ closed: true }),
      });
    } catch (err) {
      console.error('Failed to connect liveVoice agent:', err);
      sendJson({
        error: 'Could not start real-time voice session. Please check your connection or API key.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (rawData) => {
      if (!session || closed) return;
      try {
        const parsed = JSON.parse(rawData.toString()) as { audio?: unknown; text?: unknown };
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
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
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

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '/';
    const pathname = reqUrl.split('?')[0];
    if (pathname === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Kisan Saathi server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
