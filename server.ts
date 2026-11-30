import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { streamAdvisorChatAgent, type ChatTurnInput } from './server/agents/advisorChat.ts';
import { AgentValidationError } from './server/agents/cropDoctor.ts';
import { runFieldConditionsAgent } from './server/agents/fieldConditions.ts';
import { connectLiveVoiceAgent } from './server/agents/liveVoice.ts';
import { runMarketAgent } from './server/agents/marketAgent.ts';
import { runKisanOrchestrator } from './server/agents/orchestrator.ts';
import { runTtsAgent } from './server/agents/ttsAgent.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // 1. Orchestrated Multi-Agent Endpoint (transcriber -> router -> specialists -> advisor -> checker)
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
        lat?: unknown;
        lon?: unknown;
        locationLabel?: unknown;
      };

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
      });

      return res.json(result);
    } catch (error) {
      if (error instanceof AgentValidationError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('diagnose orchestrator error:', error);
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
      if (message.includes('NOT_FOUND')) {
        return res.status(502).json({
          error: 'Configured Gemini model was unavailable. Please try again.',
        });
      }
      if (message.includes('UNAVAILABLE') || message.includes('503')) {
        return res.status(503).json({
          error: 'The AI advisor is temporarily busy due to high demand. Please try again in a moment.',
        });
      }
      return res.status(500).json({
        error: 'An error occurred while analyzing your crop. Please try again.',
      });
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
        },
        (text) => {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      );

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      return res.end();
    } catch (error) {
      console.error('advisorChat agent error:', error);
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

  // 3. fieldConditions Agent Endpoint (Open-Meteo + Spray/Irrigation Advisory)
  app.get('/api/field-conditions', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      const result = await runFieldConditionsAgent({
        apiKey,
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

  // 4. marketAgent Endpoint (/data/prices.json)
  app.get('/api/market-prices', async (_req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      const result = await runMarketAgent(apiKey);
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
      if (error instanceof AgentValidationError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('ttsAgent error:', error);
      const message = error instanceof Error ? error.message : 'Server error';
      if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
        return res.status(502).json({
          error: 'Gemini API key is invalid or inactive. Please check Settings > Secrets.',
        });
      }
      if (message.includes('RESOURCE_EXHAUSTED')) {
        return res.status(429).json({
          error: 'Speech service quota is temporarily full. Please wait a moment and try again.',
        });
      }
      if (message.includes('NOT_FOUND')) {
        return res.status(502).json({
          error: 'Configured speech model was unavailable. Please try again.',
        });
      }
      if (message.includes('UNAVAILABLE') || message.includes('503')) {
        return res.status(503).json({
          error: 'Speech service is temporarily busy. Please try again in a moment.',
        });
      }
      return res.status(500).json({
        error: 'Could not generate Urdu voice audio. Please try again.',
      });
    }
  });

  const server = http.createServer(app);

  // 3. liveVoice Agent WebSocket Bridge (gemini-3.8-live)
  const wss = new WebSocketServer({ server, path: '/api/live' });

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
