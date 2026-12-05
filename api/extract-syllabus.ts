import { extractSyllabusFromImage } from '../server/syllabusExtraction';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      body = JSON.parse(body);
    }

    const result = await extractSyllabusFromImage(body);
    res.status(result.statusCode).json(result.body);
  } catch (err: any) {
    res.status(400).json({
      ok: false,
      error: err?.message || 'Malformed request body.'
    });
  }
}
