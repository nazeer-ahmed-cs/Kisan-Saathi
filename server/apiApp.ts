import dotenv from 'dotenv';
import express from 'express';
import {
  streamAdvisorChatAgent,
  type ChatTurnInput,
  type PreferredLanguage,
} from './agents/advisorChat.js';
import { AgentValidationError } from './agents/cropDoctor.js';
import { runFieldConditionsAgent } from './agents/fieldConditions.js';
import { isRateLimitOrBusyError } from './agents/geminiClient.js';
import { runMarketAgent } from './agents/marketAgent.js';
import { runKisanOrchestrator } from './agents/orchestrator.js';
import { runTranscribeForDisplay } from './agents/transcribeAgent.js';
import { runTtsAgent } from './agents/ttsAgent.js';

dotenv.config();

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
  if (raw.includes('GEMINI_TIMEOUT') || raw.includes('TIMEOUT') || raw.includes('TIMED OUT') || raw.includes('DEADLINE_EXCEEDED')) {
    return {
      status: 504,
      message: 'The AI service took too long to respond. Please try again.',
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

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'kisan-saathi',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
      }

      const body = req.body as { audioBase64?: unknown; audioMimeType?: unknown };
      const result = await runTranscribeForDisplay({
        apiKey,
        audioBase64: body?.audioBase64,
        audioMimeType: body?.audioMimeType,
      });
      return res.json(result);
    } catch (error) {
const mapped = mapFriendlyGeminiError(
        error,
        'Could not transcribe voice note. Please try again.'
      );
      return res.status(mapped.status).json({ error: mapped.message });
    }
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
      const mapped = mapFriendlyGeminiError(
        error,
        'Could not generate voice audio. Please try again.'
      );
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
