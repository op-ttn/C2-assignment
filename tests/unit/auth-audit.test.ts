import { describe, expect, it } from 'vitest';
import { redactQuery } from '../../src/audit/redact.js';
import { generateRawKey, hashKey } from '../../src/auth/apiKeys.js';
import { allowedDocTeams } from '../../src/auth/teams.js';
import { extractApiKey } from '../../src/auth/authMiddleware.js';

describe('allowedDocTeams', () => {
  it.each([
    ['hr', ['hr', 'all']],
    ['finance', ['finance', 'all']],
    ['general', ['all']],
    ['unknown', ['all']],
    ['', ['all']],
  ])('%s -> %j', (team, expected) => {
    expect(allowedDocTeams(team)).toEqual(expected);
  });
});

describe('api keys', () => {
  it('hashes deterministically and never returns the raw key', () => {
    const key = generateRawKey();
    expect(hashKey(key)).toBe(hashKey(key));
    expect(hashKey(key)).not.toContain(key);
    expect(hashKey(key)).toHaveLength(64);
    expect(generateRawKey()).not.toBe(key);
  });

  it('extracts keys from Bearer and x-api-key headers only', () => {
    expect(extractApiKey({ headers: { authorization: 'Bearer abc' } })).toBe('abc');
    expect(extractApiKey({ headers: { 'x-api-key': 'def' } })).toBe('def');
    expect(extractApiKey({ headers: { authorization: 'Basic abc' } })).toBeUndefined();
    expect(extractApiKey({ headers: {} })).toBeUndefined();
  });
});

describe('redactQuery', () => {
  it('redacts key-looking strings and bearer tokens', () => {
    const fake = generateRawKey();
    expect(redactQuery(`my key is ${fake} ok`)).toBe('my key is [REDACTED] ok');
    expect(redactQuery('Authorization: Bearer abc.def-123')).toBe('Authorization: [REDACTED]');
    expect(redactQuery('token ' + 'a1B2c3D4'.repeat(4))).toBe('token [REDACTED]');
  });

  it('keeps normal questions and truncates long ones', () => {
    expect(redactQuery('How many leave days do I get?')).toBe('How many leave days do I get?');
    expect(redactQuery('word '.repeat(200))!.length).toBeLessThanOrEqual(301);
    expect(redactQuery(undefined)).toBeNull();
  });
});
