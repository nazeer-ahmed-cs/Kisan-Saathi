import type { ServerHttpRequest, ServerHttpResponse } from '../server/httpHelpers.js';
import { handleTranscribe } from '../server/routeHandlers.js';

export const config = {
  maxDuration: 60,
};

export default async function handler(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  await handleTranscribe(req, res);
}
