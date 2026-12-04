import dotenv from 'dotenv';
import express from 'express';
import {
  handleChat,
  handleDiagnose,
  handleFieldConditions,
  handleHealth,
  handleLiveToken,
  handleMarketPrices,
  handleTranscribe,
  handleTts,
} from './routeHandlers.js';

dotenv.config();

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (req, res) => {
    void handleHealth(req, res);
  });

  app.post('/api/live-token', (req, res) => {
    void handleLiveToken(req, res);
  });

  app.post('/api/transcribe', (req, res) => {
    void handleTranscribe(req, res);
  });

  app.post('/api/diagnose', (req, res) => {
    void handleDiagnose(req, res);
  });

  app.post('/api/chat', (req, res) => {
    void handleChat(req, res);
  });

  app.get('/api/field-conditions', (req, res) => {
    void handleFieldConditions(req, res);
  });

  app.get('/api/market-prices', (req, res) => {
    void handleMarketPrices(req, res);
  });

  app.post('/api/tts', (req, res) => {
    void handleTts(req, res);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
