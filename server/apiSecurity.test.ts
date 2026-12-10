import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  executeSecuredSyllabusExtraction,
  extractBearerToken,
  MAX_JSON_PAYLOAD_BYTES,
  resolveCallerRole,
  resolveServiceAccountFilePath,
  SlidingWindowRateLimiter,
  withTimeout
} from './apiSecurity';

function createMockDb(records: Array<{ id: string; data: Record<string, any> }>) {
  return {
    collection(name: string) {
      assert.equal(name, 'users');
      return {
        doc(id: string) {
          return {
            async get() {
              const found = records.find(r => r.id === id);
              return {
                exists: Boolean(found),
                id,
                data: () => found?.data
              };
            }
          };
        },
        where(field: string, _op: string, value: any) {
          const matches = records.filter(r => r.data[field] === value);
          return {
            limit(n: number) {
              return {
                async get() {
                  return {
                    docs: matches.slice(0, n).map(r => ({
                      id: r.id,
                      data: () => r.data
                    }))
                  };
                }
              };
            }
          };
        }
      };
    }
  } as any;
}

const VALID_TOKEN = 'headerPayload.claimPayload.signaturePayload';

test('extractBearerToken extracts well-formed JWTs and rejects malformed headers', () => {
  assert.equal(extractBearerToken(`Bearer ${VALID_TOKEN}`), VALID_TOKEN);
  assert.equal(extractBearerToken(`bearer ${VALID_TOKEN}`), VALID_TOKEN);
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken('Basic abcdef'), null);
  assert.equal(extractBearerToken('Bearer not-a-jwt'), null);
});

test('SlidingWindowRateLimiter enforces limits, computes Retry-After, and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter(2, 10_000);
  assert.equal(limiter.consume('uid-1', 1000).allowed, true);
  assert.equal(limiter.consume('uid-1', 2000).allowed, true);

  const blocked = limiter.consume('uid-1', 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 8);

  const afterReset = limiter.consume('uid-1', 12_000);
  assert.equal(afterReset.allowed, true);
});

test('resolveCallerRole supports uid/email fallback and fails closed on ambiguity', async () => {
  const db = createMockDb([
    { id: 'doc-fac', data: { uid: 'uid-fac', role: 'faculty', email: 'fac@nitandhra.ac.in' } },
    { id: 'doc-amb-1', data: { uid: 'uid-amb', role: 'faculty', email: 'a@nitandhra.ac.in' } },
    { id: 'doc-amb-2', data: { uid: 'uid-amb', role: 'student', email: 'b@nitandhra.ac.in' } },
    { id: 'doc-mail', data: { role: 'hod', email: 'hod.eee@nitandhra.ac.in' } }
  ]);

  const byUidField = await resolveCallerRole({ uid: 'uid-fac', email: 'fac@nitandhra.ac.in' } as any, db);
  assert.deepEqual(byUidField, { role: 'faculty', userDocId: 'doc-fac' });

  const ambiguous = await resolveCallerRole({ uid: 'uid-amb' } as any, db);
  assert.equal(ambiguous, null);

  const byVerifiedEmail = await resolveCallerRole(
    { uid: 'uid-fresh', email: 'HOD.EEE@nitandhra.ac.in', email_verified: true } as any,
    db
  );
  assert.deepEqual(byVerifiedEmail, { role: 'hod', userDocId: 'doc-mail' });

  const unverifiedEmail = await resolveCallerRole(
    { uid: 'uid-fresh', email: 'hod.eee@nitandhra.ac.in', email_verified: false } as any,
    db
  );
  assert.equal(unverifiedEmail, null);
});

test('executeSecuredSyllabusExtraction enforces 401, checkRevoked=true, 403, 413, 415, and 429', async () => {
  const db = createMockDb([
    { id: 'uid-student', data: { role: 'student' } },
    { id: 'uid-lab', data: { role: 'lab_assistant' } },
    { id: 'uid-faculty', data: { role: 'faculty' } }
  ]);

  let observedCheckRevoked: boolean | undefined;
  const adminServices = {
    async verifyIdToken(token: string, checkRevoked = false) {
      observedCheckRevoked = checkRevoked;
      if (token === 'revoked.jwt.token') {
        throw new Error('auth/id-token-revoked');
      }
      if (token === 'student.jwt.token') return { uid: 'uid-student' } as any;
      if (token === 'lab.jwt.token') return { uid: 'uid-lab' } as any;
      if (token === 'faculty.jwt.token') return { uid: 'uid-faculty' } as any;
      throw new Error('auth/invalid-id-token');
    },
    db
  };

  // Missing token -> 401
  const missingAuth = await executeSecuredSyllabusExtraction(
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: {} },
    { adminServices }
  );
  assert.equal(missingAuth.statusCode, 401);

  // Revoked token -> 401 and verifies checkRevoked=true
  const revokedAuth = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer revoked.jwt.token' },
      body: {}
    },
    { adminServices }
  );
  assert.equal(revokedAuth.statusCode, 401);
  assert.equal(observedCheckRevoked, true);

  // Oversized payload -> 413
  const oversized = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer faculty.jwt.token' },
      body: {},
      rawByteLength: MAX_JSON_PAYLOAD_BYTES + 1
    },
    { adminServices }
  );
  assert.equal(oversized.statusCode, 413);

  // Wrong Content-Type -> 415
  const wrongMime = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain', authorization: 'Bearer faculty.jwt.token' },
      body: {}
    },
    { adminServices }
  );
  assert.equal(wrongMime.statusCode, 415);

  // Student or lab_assistant -> 403
  const studentForbidden = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer student.jwt.token' },
      body: {}
    },
    { adminServices }
  );
  assert.equal(studentForbidden.statusCode, 403);

  const labForbidden = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer lab.jwt.token' },
      body: {}
    },
    { adminServices }
  );
  assert.equal(labForbidden.statusCode, 403);

  // Authorized faculty succeeds and binds teacherId; limiter triggers 429 on excess requests
  const uidLimiter = new SlidingWindowRateLimiter(1, 60_000);
  const ipLimiter = new SlidingWindowRateLimiter(10, 60_000);
  let capturedTeacherId: string | undefined;

  const okRes = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer faculty.jwt.token' },
      body: { subjectId: 'sub-1', teacherId: 'spoofed-other-teacher' },
      clientIp: '10.0.0.1'
    },
    {
      adminServices,
      uidLimiter,
      ipLimiter,
      extractFn: async (body) => {
        capturedTeacherId = body.teacherId;
        return { statusCode: 200, body: { ok: true, data: { units: [] } } };
      }
    }
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(capturedTeacherId, 'uid-faculty');

  const rateLimitedRes = await executeSecuredSyllabusExtraction(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer faculty.jwt.token' },
      body: { subjectId: 'sub-1' },
      clientIp: '10.0.0.1'
    },
    { adminServices, uidLimiter, ipLimiter }
  );
  assert.equal(rateLimitedRes.statusCode, 429);
  assert.ok(Number(rateLimitedRes.headers?.['Retry-After']) >= 1);
});

test('vercel.json and security rules contain required production hardening invariants', () => {
  const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const vercelRaw = fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8');
  const vercel = JSON.parse(vercelRaw);

  const globalHeaders = vercel.headers.find((entry: any) => entry.source === '/(.*)')?.headers || [];
  const headerMap = Object.fromEntries(globalHeaders.map((h: any) => [h.key, h.value]));

  assert.equal(headerMap['X-Content-Type-Options'], 'nosniff');
  assert.equal(headerMap['X-Frame-Options'], 'DENY');
  assert.equal(headerMap['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.match(headerMap['Permissions-Policy'], /camera=\(self\)/);
  assert.match(headerMap['Strict-Transport-Security'], /max-age=63072000/);
  assert.match(headerMap['Content-Security-Policy'], /frame-ancestors 'none'/);

  const storageRules = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
  assert.doesNotMatch(storageRules, /allow write:\s*if\s*isSignedIn\(\)/);
  assert.doesNotMatch(storageRules, /allow delete:\s*if\s*isSignedIn\(\)/);
  assert.match(storageRules, /firestore\.get\(\/databases\/\(default\)\/documents\/users\/\$\(request\.auth\.uid\)\)/);

  const firestoreRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const announcementMatches = firestoreRules.match(/match \/announcements\/\{announcementId\}/g) || [];
  assert.equal(announcementMatches.length, 1);
  assert.match(firestoreRules, /match \/marks\/\{markId\}[\s\S]*isDeptScopedAssessmentOrMarkWrite\(\)/);
  assert.match(firestoreRules, /match \/timetables\/\{sectionId\}[\s\S]*isDeptScopedFacultyOrHod\(\)/);
});

test('executeSecuredAiAssistant enforces auth, role scoping, rate limits, and server-only GEMINI_API_KEY', async () => {
  const { executeSecuredAiAssistant } = await import('./aiAssistant');
  const db = createMockDb([
    { id: 'uid-student', data: { role: 'student' } },
    { id: 'uid-none', data: { role: 'guest_unknown' } }
  ]);

  const adminServices = {
    async verifyIdToken(token: string) {
      if (token === 'student.jwt.token') return { uid: 'uid-student' } as any;
      if (token === 'guest.jwt.token') return { uid: 'uid-none' } as any;
      throw new Error('auth/invalid-id-token');
    },
    db
  };

  const unauth = await executeSecuredAiAssistant(
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: { prompt: 'hello' } },
    { adminServices }
  );
  assert.equal(unauth.statusCode, 401);

  const forbidden = await executeSecuredAiAssistant(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer guest.jwt.token' },
      body: { prompt: 'hello' }
    },
    { adminServices }
  );
  assert.equal(forbidden.statusCode, 403);

  const missingKey = await executeSecuredAiAssistant(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer student.jwt.token' },
      body: { mode: 'companion', prompt: 'Explain KVL' }
    },
    { adminServices, env: {} }
  );
  assert.equal(missingKey.statusCode, 503);

  let usedApiKey = '';
  const okRes = await executeSecuredAiAssistant(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer student.jwt.token' },
      body: { mode: 'copilot', prompt: 'Attendance threshold?' }
    },
    {
      adminServices,
      env: { GEMINI_API_KEY: 'server-secret-only' },
      generateTextFn: async (_prompt, key) => {
        usedApiKey = key;
        return 'Minimum threshold is 75%.';
      }
    }
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.data.text, 'Minimum threshold is 75%.');
  assert.equal(usedApiKey, 'server-secret-only');
});

test('executeSecuredAiAssistant supports multi-turn history (max 8) and returns 504 AI_TIMEOUT on slow calls', async () => {
  const {
    executeSecuredAiAssistant,
    sanitizeAssistantHistory
  } = await import('./aiAssistant');

  const rawTurns = Array.from({ length: 12 }, (_, idx) => ({
    role: idx % 2 === 0 ? 'user' : 'model',
    text: `Turn ${idx + 1}`
  }));
  const sanitized = sanitizeAssistantHistory([
    ...rawTurns,
    { role: 'invalid', text: 'skip me' },
    { role: 'user', text: '   ' }
  ]);
  assert.equal(sanitized.length, 8);
  assert.equal(sanitized[0].text, 'Turn 5');
  assert.equal(sanitized[7].text, 'Turn 12');

  const db = createMockDb([{ id: 'uid-student', data: { role: 'student' } }]);
  const adminServices = {
    async verifyIdToken() {
      return { uid: 'uid-student' } as any;
    },
    db
  };

  let capturedHistoryLen = 0;
  let capturedSystemPrompt = '';
  const historyRes = await executeSecuredAiAssistant(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer student.jwt.token' },
      body: {
        mode: 'intelligence',
        prompt: 'What next?',
        history: [
          { role: 'user', text: 'Explain PID controller' },
          { role: 'model', text: 'PID uses P, I, and D terms.' }
        ]
      }
    },
    {
      adminServices,
      env: { GEMINI_API_KEY: 'server-secret-only' },
      generateTextFn: async (_prompt, _key, ctx) => {
        capturedHistoryLen = ctx?.history.length || 0;
        capturedSystemPrompt = ctx?.systemInstruction || '';
        return 'Next, tune Kp first.';
      }
    }
  );
  assert.equal(historyRes.statusCode, 200);
  assert.equal(capturedHistoryLen, 2);
  assert.match(capturedSystemPrompt, /Non-Local Outing/);

  const timeoutRes = await executeSecuredAiAssistant(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer student.jwt.token' },
      body: { mode: 'intelligence', prompt: 'Slow question' }
    },
    {
      adminServices,
      env: { GEMINI_API_KEY: 'server-secret-only' },
      timeoutMs: 15,
      generateTextFn: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve('Too late'), 150);
        })
    }
  );
  assert.equal(timeoutRes.statusCode, 504);
  assert.equal(timeoutRes.body.code, 'AI_TIMEOUT');
});

test('resolveServiceAccountFilePath resolves relative paths safely and rejects traversal; withTimeout rejects cleanly', async () => {
  const fakeBase = path.resolve('/repo/academiccore');
  assert.equal(
    resolveServiceAccountFilePath('academiccore-face-engine/backend/secrets/sa.json', fakeBase),
    path.join(fakeBase, 'academiccore-face-engine', 'backend', 'secrets', 'sa.json')
  );
  assert.throws(() => resolveServiceAccountFilePath('../outside-secret.json', fakeBase));

  await assert.rejects(
    () => withTimeout(new Promise((resolve) => setTimeout(resolve, 100)), 10, 'TestOp'),
    /TestOp timed out/
  );
});

test('client src/ and .env.example contain zero browser Gemini API keys or @google/genai imports', async () => {
  const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const srcDir = path.join(rootDir, 'src');

  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  walk(srcDir);

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /VITE_GEMINI_API_KEY/, `Unexpected VITE_GEMINI_API_KEY reference in ${file}`);
    assert.doesNotMatch(content, /@google\/genai/, `Unexpected browser @google/genai import in ${file}`);
    assert.doesNotMatch(
      content,
      /=\s*(?:\(?import\.meta(?:\s+as\s+any)?\)?)\.env\s*(\|\||$)/m,
      `Avoid capturing bare import.meta.env dictionary in ${file}`
    );
  }

  const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
  assert.doesNotMatch(envExample, /VITE_GEMINI_API_KEY/);
  assert.match(envExample, /GEMINI_API_KEY=/);

  const { requestAuthenticatedAiAssistant } = await import('../src/services/aiApiClient');
  const offlineRes = await requestAuthenticatedAiAssistant({
    mode: 'intelligence',
    prompt: 'How does attendance threshold work?'
  });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.source, 'offline');
  assert.match(offlineRes.errorMessage || '', /Sign in with an active institutional session/i);
});
