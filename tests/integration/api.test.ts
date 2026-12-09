import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentResult } from '../../src/agent/graph.js';
import { createApp } from '../../src/api/app.js';
import { closePool } from '../../src/db/pool.js';
import { IDK_MESSAGE } from '../../src/shared/constants.js';
import type { AuthContext } from '../../src/shared/types.js';
import { auditRowsSince, lastAuditId, stackAvailable } from '../helpers/stack.js';

const ready = await stackAvailable();

const answer: AgentResult = {
  answer: '24 days',
  citations: [
    {
      doc_id: 'hr-leave-policy',
      title: 'Leave Policy',
      section: 'Annual Leave',
      section_id: 'annual-leave',
      version: '2.0',
    },
  ],
  grounded: true,
  outcome: 'answered',
  path: [],
};

// Fake verifier and agent: these tests cover HTTP behaviour only (the DB is used for audit rows).
const verify = async (key: string | undefined): Promise<AuthContext | null> =>
  key === 'good-key' ? { team: 'hr', keyPrefix: 'good-k' } : null;
const app = createApp({
  verify,
  ask: async (_auth, q) =>
    q.includes('unknown')
      ? { ...answer, answer: IDK_MESSAGE, citations: [], grounded: false, outcome: 'idk' }
      : answer,
});

describe.skipIf(!ready)('REST API (needs Postgres for audit rows)', () => {
  afterAll(async () => {
    await closePool();
  });

  it('returns an identical 401 for missing and bad keys', async () => {
    const none = await request(app).post('/ask').send({ question: 'hi' });
    const bad = await request(app)
      .post('/ask')
      .set('Authorization', 'Bearer nope')
      .send({ question: 'hi' });
    const secure = await request(app).get('/health/secure');
    for (const res of [none, bad, secure]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    }
  });

  it('accepts Bearer and x-api-key and exposes the team only through the server', async () => {
    const bearer = await request(app).get('/health/secure').set('Authorization', 'Bearer good-key');
    const header = await request(app).get('/health/secure').set('x-api-key', 'good-key');
    expect(bearer.status).toBe(200);
    expect(header.body.team).toBe('hr');
  });

  it('answers with citations and groundedness', async () => {
    const res = await request(app)
      .post('/ask')
      .set('Authorization', 'Bearer good-key')
      .send({ question: 'leave days?' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ answer: '24 days', citations: answer.citations, grounded: true });
  });

  it('validates the body (empty, missing, too long, extra fields such as team)', async () => {
    const post = (body: unknown) =>
      request(app)
        .post('/ask')
        .set('Authorization', 'Bearer good-key')
        .send(body as object);
    expect((await post({ question: '' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ question: 'x'.repeat(1001) })).status).toBe(400);
    expect((await post({ question: 'hi', team: 'hr' })).status).toBe(400);
  });

  it('returns 400 for malformed JSON without leaking details', async () => {
    const res = await request(app)
      .post('/ask')
      .set('Authorization', 'Bearer good-key')
      .set('Content-Type', 'application/json')
      .send('{"question": ');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid_request' });
  });

  it('writes one audit row per call, including failed authentication', async () => {
    const before = await lastAuditId();
    await request(app).post('/ask').send({ question: 'x' });
    await request(app)
      .post('/ask')
      .set('Authorization', 'Bearer good-key')
      .send({ question: 'leave days?' });
    await request(app)
      .post('/ask')
      .set('Authorization', 'Bearer good-key')
      .send({ question: 'unknown thing' });
    const rows = await auditRowsSince(before);
    expect(rows.map((r) => [r.tool, r.channel, r.outcome, r.team])).toEqual([
      ['ask', 'rest', 'unauthorized', null],
      ['ask', 'rest', 'ok', 'hr'],
      ['ask', 'rest', 'no_results', 'hr'],
    ]);
  });

  it('serves /health without authentication and 404s unknown routes', async () => {
    expect((await request(app).get('/health')).body).toEqual({ status: 'ok' });
    expect((await request(app).get('/nope')).status).toBe(404);
  });
});
