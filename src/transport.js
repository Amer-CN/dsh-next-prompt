/** Static, versioned Typert descriptors shared by the two plugin faces. */
export const PACKAGE = '@amer994/dsh-next-prompt';
export const SERVICE = 'nextPrompt';
export const COMPOSER_SKIP = 'composer_unavailable';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SID = /^[a-zA-Z0-9_~:.~-]{1,160}$/;
const nonNegative = v => Number.isSafeInteger(v) && v >= 0;
const identityFields = { sessionId: v => typeof v === 'string' && SID.test(v), composerId: v => typeof v === 'string' && UUID.test(v) };
const leaseFields = { ...identityFields, nonce: v => typeof v === 'string' && UUID.test(v), endSeq: nonNegative, draftRev: nonNegative };
const method = (name, fields, { stream = false, cancellation = false } = {}) => ({
  id: `${PACKAGE}#${SERVICE}/${name}`, service: SERVICE, namespace: SERVICE, method: name,
  invocation: { kind: 'direct' }, ...(stream ? { mode: 'stream' } : {}),
  ...(cancellation ? { cancellation: { parameter: 'signal' } } : {}),
  parameters: fields == null ? [] : [{ name: 'request', wire: 'request', source: 'json', codec: {
    mode: 'strict', typeSymbol: `${PACKAGE}/types#${name}Request`,
    create: () => ({ parse(input) {
      const keys = Object.keys(fields);
      if (!input || typeof input !== 'object' || Array.isArray(input) || Reflect.ownKeys(input).length !== keys.length) throw new TypeError('Invalid request');
      const out = {};
      for (const key of keys) {
        const item = Object.getOwnPropertyDescriptor(input, key);
        if (!item?.enumerable || !Object.hasOwn(item, 'value') || !fields[key](item.value)) throw new TypeError('Invalid request field');
        out[key] = item.value;
      }
      return out;
    } }),
  } }],
  result: { mode: 'src-json' },
});
export const contribution = { package: PACKAGE, descriptors: [
  method('follow', identityFields, { stream: true, cancellation: true }),
  method('start', leaseFields, { cancellation: true }),
  method('invalidate', leaseFields),
  method('metric', { ...leaseFields, event: v => ['shown', 'accepted', 'dismissed', 'expired'].includes(v) }),
  method('skip', { ...leaseFields, reason: v => v === COMPOSER_SKIP }),
  method('summary', null),
] };
export const hostContribution = { package: PACKAGE, face: 'host', schemas: [],
  model: { services: [], objects: [], events: [] }, invocations: contribution.descriptors };

export function createFrameQueue(signal, onClose = () => {}) {
  const frames = [];
  let closed = false, wake;
  const close = () => {
    if (closed) return;
    closed = true;
    frames.length = 0;
    signal.removeEventListener('abort', close);
    wake?.();
    onClose();
  };
  if (signal.aborted) close();
  else signal.addEventListener('abort', close, { once: true });
  return {
    send(frame) {
      if (closed) return;
      if (frames.length >= 8) return close();
      frames.push(Object.freeze({ ...frame }));
      wake?.();
    },
    close,
    async *iterate() {
      try {
        while (!closed) {
          if (frames.length) yield frames.shift();
          else await new Promise(resolve => { wake = resolve; });
        }
      } finally { close(); }
    },
  };
}

function plainText(blocks, allowReasoning = false) {
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > 12) return null;
  let text = '';
  for (const block of blocks) {
    if (block?.type === 'reasoning' && allowReasoning) continue;
    if (block?.type !== 'text' || typeof block.text !== 'string' || text.length + block.text.length > 4096) return null;
    text += (text ? '\n' : '') + block.text;
  }
  return text && !text.startsWith('/') ? text : null;
}

/** Select only the narrow facts from new commits; do not materialize any history. */
export function normalizeEvent(event) {
  if (!nonNegative(event?.seq)) return null;
  const { seq, data, type } = event;
  const unsafe = () => ({ type: 'unsafe', seq });
  if (typeof type === 'string' && (type === 'tool' || type.startsWith('tool/'))) return unsafe();
  if (type === 'turn/start' || type === 'turn/end') {
    if (!nonNegative(data?.turn)) return unsafe();
    return { seq, type, turn: data.turn, ...(type === 'turn/end' ? { completed: data.reason?.kind === 'completed' } : {}) };
  }
  if (type === 'user/message') {
    const text = data?.role === 'user' && data.source?.kind === 'user' && event.sourceEventSeqs === undefined
      ? plainText(data.content) : null;
    return { seq, type, human: typeof text === 'string', text };
  }
  if (type === 'assistant/message') {
    const message = data?.message;
    const source = message?.source;
    if (data?.interrupted || event.sourceEventSeqs !== undefined || message?.role !== 'assistant' || source?.kind !== 'model'
      || !nonNegative(data.turn) || typeof source.provider !== 'string' || !source.provider.trim()
      || typeof source.model !== 'string' || !source.model.trim()) return unsafe();
    // A tool-producing step is not the final answer. Never read tool arguments, results or reasoning text.
    if (Array.isArray(message.content) && message.content.length <= 12 && message.content.some(block => block?.type === 'tool-call')) {
      return { type: 'step/tool', seq, turn: data.turn };
    }
    const text = plainText(message.content, true);
    if (text == null) return unsafe();
    return { seq, type, turn: data.turn, text, provider: source.provider, model: source.model };
  }
  if (type === 'assistant/attempt' || type === 'request/error' || type === 'turn/error') return unsafe();
  return null;
}
