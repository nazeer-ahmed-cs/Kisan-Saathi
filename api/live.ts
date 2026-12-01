import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { connectLiveVoiceAgent } from '../server/agents/liveVoice.js';

const server = http.createServer((_req, res) => {
  res.statusCode = 426;
  res.setHeader('Content-Type', 'text/plain');
  res.end('Upgrade Required');
});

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

server.on('upgrade', (request, socket, head) => {
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

export default server;
