import test from 'node:test';
import assert from 'node:assert/strict';

const transport = await import('../src/transport.js').catch(() => null);
const sessionId = 's-1', composerId = '5b1a9ff0-f1d9-4a63-bdfb-6c4707ce07aa';
const lease = { sessionId, composerId, nonce: '45e08640-a8b8-4f0e-b4ac-37eba6cb963d', endSeq: 70, draftRev: 3 };

test('wire contributions share a static namespace and reject extra fields or invalid identities', () => {
  assert.ok(transport, 'Static transport not implemented');
  const { contribution, hostContribution } = transport;
  assert.deepEqual(hostContribution.invocations, contribution.descriptors);
  const direct = contribution.descriptors.find(d => d.method === 'start');
  assert.equal(direct.invocation.kind, 'direct');
  const { parse } = direct.parameters[0].codec.create();
  assert.deepEqual(parse(lease), lease);
  for (const invalid of [{ ...lease, draft: 'private' }, { ...lease, endSeq: -1 }, { ...lease, nonce: 'invalid' }, { ...lease, sessionId: ' ' }]) {
    assert.throws(() => parse(invalid));
  }
});

test('only composer_unavailable and the exact lease fields pass the skip codec', () => {
  const descriptor = transport.contribution.descriptors.find(item => item.method === 'skip');
  assert.ok(descriptor, 'skip is registered on nextPrompt');
  assert.equal(descriptor.id, '@amer994/dsh-next-prompt#nextPrompt/skip');
  assert.equal(descriptor.invocation.kind, 'direct');
  const { parse } = descriptor.parameters[0].codec.create();
  const valid = { ...lease, reason: 'composer_unavailable' };
  assert.deepEqual(parse(valid), valid);
  for (const reason of ['ineligible_turn', 'route_or_reasoning_unsupported', 'generation_empty_or_failed',
    'concurrency_busy', 'offer_expired', 'private detail', undefined]) {
    assert.throws(() => parse({ ...lease, reason }), TypeError);
  }
  assert.throws(() => parse({ ...valid, draft: 'private' }), TypeError);
  assert.throws(() => parse({ ...valid, draftRev: -1 }), TypeError);
  assert.throws(() => parse(lease), TypeError);
});

test('turn normalizer reads only bounded plain text and distinct live event facts', () => {
  assert.ok(transport, 'Static transport not implemented');
  const { normalizeEvent } = transport;
  const user = { seq: 3, time: 100, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '核对改动' }] } };
  assert.deepEqual(normalizeEvent(user), { seq: 3, type: 'user/message', human: true, text: '核对改动' });
  assert.equal(normalizeEvent({ ...user, data: { ...user.data, content: [...user.data.content, { type: 'image' }] } }).human, false);
  assert.equal(normalizeEvent({ ...user, data: { ...user.data, source: { kind: 'system' } } }).human, false);
  assert.equal(normalizeEvent({ ...user, sourceEventSeqs: [1] }).human, false);
  const assistant = { seq: 4, type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', source: { kind: 'model', provider: 'test', model: 'm' }, content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text: '改动完成' }] } } };
  assert.deepEqual(normalizeEvent(assistant), { type: 'assistant/message', seq: 4, turn: 1, text: '改动完成', provider: 'test', model: 'm' });
  for (const route of [
    { provider: '', model: 'm' }, { provider: '  ', model: 'm' }, { provider: 'test', model: '' },
    { provider: 'test', model: '   ' }, { provider: 4, model: 'm' }, { provider: 'test', model: 4 },
    { provider: undefined, model: 'm' }, { provider: 'test', model: undefined },
  ]) {
    const malformed = { ...assistant, data: { ...assistant.data,
      message: { ...assistant.data.message, source: { ...assistant.data.message.source, ...route } } } };
    assert.equal(normalizeEvent(malformed)?.type, 'unsafe', JSON.stringify(route));
  }
  assert.equal(normalizeEvent({ ...assistant, data: { ...assistant.data, interrupted: true } }).type, 'unsafe');
  assert.equal(normalizeEvent({ seq: 6, type: 'tool/call', data: { turn: 1, name: 'search' } }).type, 'unsafe');
  assert.equal(normalizeEvent({ seq: 7, type: 'tool/result', data: { turn: 1, result: 'private' } }).type, 'unsafe');
  assert.equal(normalizeEvent({ seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }).completed, true);
  assert.equal(normalizeEvent({ seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } }).completed, false);
});

test('immutable stream offers are bounded and disconnection wakes pending reader', async () => {
  assert.ok(transport, 'Static transport not implemented');
  const { createFrameQueue } = transport;
  const ctrl = new AbortController();
  const queue = createFrameQueue(ctrl.signal);
  const iterator = queue.iterate();
  queue.send({ type: 'clear' });
  queue.send({ type: 'offer', nonce: lease.nonce, endSeq: 8 });
  assert.equal((await iterator.next()).value.type, 'clear');
  assert.equal((await iterator.next()).value.type, 'offer');
  const read = iterator.next();
  ctrl.abort();
  assert.equal((await read).done, true);
});
