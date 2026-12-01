import dotenv from 'dotenv';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { connectLiveVoiceAgent } from './server/agents/liveVoice.js';
import { createApiApp } from './server/apiApp.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = createApiApp();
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
    app.use(
      (await import('express')).default.static(distPath)
    );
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
