import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAffected, severityOf, fixedVersionsFor } from '../dist/api/osv.js';

const vuln = (events, extra = {}) => ({
  id: 'TEST-1',
  affected: [{ package: { name: 'foo', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events }], ...extra }],
});

test('isAffected: introduced/fixed range', () => {
  const v = vuln([{ introduced: '1.0.0' }, { fixed: '1.5.0' }]);
  assert.equal(isAffected(v, 'foo', '0.9.0'), false);
  assert.equal(isAffected(v, 'foo', '1.0.0'), true);
  assert.equal(isAffected(v, 'foo', '1.4.9'), true);
  assert.equal(isAffected(v, 'foo', '1.5.0'), false);
  assert.equal(isAffected(v, 'bar', '1.2.0'), false);
});

test('isAffected: introduced at 0 and multiple ranges', () => {
  const v = vuln([{ introduced: '0' }, { fixed: '1.2.0' }, { introduced: '2.0.0' }, { fixed: '2.3.0' }]);
  assert.equal(isAffected(v, 'foo', '0.0.1'), true);
  assert.equal(isAffected(v, 'foo', '1.2.0'), false);
  assert.equal(isAffected(v, 'foo', '1.9.0'), false);
  assert.equal(isAffected(v, 'foo', '2.0.0'), true);
  assert.equal(isAffected(v, 'foo', '2.3.0'), false);
});

test('isAffected: last_affected boundary', () => {
  const v = vuln([{ introduced: '1.0.0' }, { last_affected: '1.2.0' }]);
  assert.equal(isAffected(v, 'foo', '1.2.0'), true);
  assert.equal(isAffected(v, 'foo', '1.2.1'), false);
});

test('isAffected: explicit versions list and GIT range ignored', () => {
  const v = { id: 'T', affected: [{ package: { name: 'foo', ecosystem: 'npm' }, versions: ['3.1.0'] }, { package: { name: 'foo', ecosystem: 'npm' }, ranges: [{ type: 'GIT', events: [{ introduced: '0' }] }] }] };
  assert.equal(isAffected(v, 'foo', '3.1.0'), true);
  assert.equal(isAffected(v, 'foo', '3.0.0'), false);
});

test('fixedVersionsFor collects and sorts fixed versions', () => {
  const v = vuln([{ introduced: '1.0.0' }, { fixed: '1.5.0' }, { introduced: '2.0.0' }, { fixed: '2.2.0' }]);
  assert.deepEqual(fixedVersionsFor(v, 'foo'), ['1.5.0', '2.2.0']);
});

test('severityOf: CVSS v3 critical and medium', () => {
  const sev = (score) => severityOf({ id: 'X', severity: [{ type: 'CVSS_V3', score }] });
  assert.equal(sev('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 'CRITICAL');
  assert.equal(sev('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N'), 'MEDIUM');
  assert.equal(sev('CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:N/I:N/A:N'), 'UNKNOWN');
});

test('severityOf: database label, MAL prefix, invalid vector', () => {
  assert.equal(severityOf({ id: 'X', database_specific: { severity: 'MODERATE' } }), 'MEDIUM');
  assert.equal(severityOf({ id: 'MAL-2024-1' }), 'CRITICAL');
  assert.equal(severityOf({ id: 'X', severity: [{ type: 'CVSS_V3', score: 'not-a-vector' }] }), 'UNKNOWN');
});

test('OsvClient records partial batch failures instead of looking clean', async () => {
  const { OsvClient } = await import('../dist/api/osv.js');
  let call = 0;
  const client = new OsvClient({ json: async () => (++call === 1 ? { results: [{ vulns: [] }] } : null) });
  const pkgs = Array.from({ length: 501 }, (_, i) => ({ name: `p${i}`, version: '1.0.0' }));
  const res = await client.queryBatch(pkgs);
  assert.equal(res.complete, false);
  assert.equal(res.chunks, 2);
  assert.equal(res.failedChunks, 1);
  assert.equal(res.ids.size, 500);
});

test('OsvClient records failed pagination pages', async () => {
  const { OsvClient } = await import('../dist/api/osv.js');
  const client = new OsvClient({
    json: async (url) => (url.endsWith('/querybatch')
      ? { results: [{ vulns: [{ id: 'A' }], next_page_token: 'next' }] }
      : null),
  });
  const res = await client.queryBatch([{ name: 'foo', version: '1.0.0' }]);
  assert.equal(res.complete, false);
  assert.equal(res.failedPages, 1);
  assert.deepEqual(res.ids.get('foo@1.0.0'), ['A']);
});

test('OsvClient returns null only when every batch chunk fails', async () => {
  const { OsvClient } = await import('../dist/api/osv.js');
  const client = new OsvClient({ json: async () => null });
  assert.equal(await client.queryBatch([{ name: 'foo', version: '1.0.0' }]), null);
});
