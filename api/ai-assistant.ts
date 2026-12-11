import { extractClientIp } from '../server/apiSecurity.ts';
import { executeSecuredAiAssistant, MAX_AI_ASSISTANT_PAYLOAD_BYTES } from '../server/aiAssistant.ts';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '256kb'
    }
  }
};

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  const contentLength = Number(req.headers?.['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_AI_ASSISTANT_PAYLOAD_BYTES) {
    res.status(413).json({ ok: false, error: 'AI prompt payload exceeds maximum allowed size.' });
    return;
  }

  let parsedBody: unknown = req.body;
  let rawByteLength: number | undefined;

  try {
    if (typeof parsedBody === 'string') {
      rawByteLength = Buffer.byteLength(parsedBody, 'utf-8');
      if (rawByteLength > MAX_AI_ASSISTANT_PAYLOAD_BYTES) {
        res.status(413).json({ ok: false, error: 'AI prompt payload exceeds maximum allowed size.' });
        return;
      }
      parsedBody = parsedBody ? JSON.parse(parsedBody) : {};
    } else if (parsedBody && typeof parsedBody === 'object') {
      rawByteLength = Buffer.byteLength(JSON.stringify(parsedBody), 'utf-8');
    }
  } catch {
    res.status(400).json({ ok: false, error: 'Malformed JSON request body.' });
    return;
  }

  try {
    const result = await executeSecuredAiAssistant({
      method: req.method,
      headers: req.headers || {},
      body: parsedBody,
      rawByteLength,
      clientIp: extractClientIp(req.headers || {}, req.socket?.remoteAddress)
    });

    if (result.headers) {
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
    }

    res.status(result.statusCode).json(result.body);
  } catch {
    res.status(500).json({
      ok: false,
      error: 'Unexpected server error while processing AI assistant request.'
    });
  }
}
