window.__ModuleLoader__.load({
  id: "@amer994/dsh-next-prompt",
  factory(require) {
    const React = require('react');
/** Static, versioned Typert descriptors shared by the two plugin faces. */
const PACKAGE = '@amer994/dsh-next-prompt';
const SERVICE = 'nextPrompt';
const COMPOSER_SKIP = 'composer_unavailable';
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
const contribution = { package: PACKAGE, descriptors: [
  method('follow', identityFields, { stream: true, cancellation: true }),
  method('start', leaseFields, { cancellation: true }),
  method('invalidate', leaseFields),
  method('metric', { ...leaseFields, event: v => ['shown', 'accepted', 'dismissed', 'expired'].includes(v) }),
  method('skip', { ...leaseFields, reason: v => v === COMPOSER_SKIP }),
  method('summary', null),
] };
const hostContribution = { package: PACKAGE, face: 'host', schemas: [],
  model: { services: [], objects: [], events: [] }, invocations: contribution.descriptors };

function createFrameQueue(signal, onClose = () => {}) {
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
function normalizeEvent(event) {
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

/** Card-local bridge. The adapter never owns the draft, focus, or submission. */
function installComposer({ anchor, getSessionId, getState, inputActions,
  getCandidate = () => anchor, onInvalidate = () => {}, onAccept = () => {}, onChange = () => {} }) {
  const card = anchor?.closest('[data-composer-card]');
  const doc = card?.ownerDocument;
  if (!doc || typeof inputActions?.captureInsertion !== 'function' || typeof inputActions.insertText !== 'function') return null;
  const view = doc.defaultView;
  const ownEditor = () => {
    const all = card.querySelectorAll('[data-composer-input]');
    if (all.length !== 1 || all[0].closest('[data-composer-card]') !== card) return null;
    return all[0] instanceof view.HTMLElement ? all[0] : null;
  };
  const editor = ownEditor();
  if (!editor) return null;
  const isVisible = node => {
    const visibleByStyle = typeof node?.checkVisibility === 'function'
      ? node.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })
      : (() => {
        const style = view.getComputedStyle(node);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
      })();
    if (!node?.isConnected || doc.visibilityState !== 'visible' || !visibleByStyle) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
      && rect.top < view.innerHeight && rect.left < view.innerWidth;
  };
  const MENU = '[aria-expanded="true"], [aria-activedescendant]:not([aria-activedescendant=""]), [role="listbox"], [role="menu"], [data-composer-popup-open]';
  const menuOpen = () => Array.from(card.querySelectorAll(MENU)).some(isVisible);
  const domEmpty = () => {
    const nodes = editor.childNodes;
    if (!nodes.length) return true;
    if (nodes.length !== 1 || nodes[0].nodeType !== 1) return false;
    const only = nodes[0];
    if (only.tagName === 'BR') return !only.childNodes.length;
    return only.tagName === 'P' && (!only.childNodes.length || (only.childNodes.length === 1 && only.firstChild.nodeName === 'BR'));
  };
  let epoch = 0;
  let disposed = false;
  let composing = false;
  let proposal = null;
  let captured = null;
  let timer;
  const current = () => {
    const id = getSessionId();
    if (disposed || composing || !id || card.getAttribute('data-composer-session') !== id || ownEditor() !== editor
      || !anchor.isConnected || anchor.closest('[data-composer-card]') !== card
      || editor.getAttribute('contenteditable') !== 'true' || editor.closest('[inert],[aria-disabled="true"],[hidden]')
      || editor.getAttribute('aria-readonly') === 'true' || editor.hasAttribute('data-composer-composing')
      || !isVisible(editor) || !domEmpty() || menuOpen()) return null;
    const s = getState();
    if (!s || s.draft !== '' || s.phase !== 'plain' || s.claim !== undefined
      || !Number.isSafeInteger(s.draftRev) || s.draftRev < 0
      || ![s.occurrences, s.attachmentIds, s.queue].every(x => Array.isArray(x) && x.length === 0)) return null;
    return { id, rev: s.draftRev };
  };
  const clear = (reason, notify = true) => {
    clearTimeout(timer);
    const had = captured !== null || proposal !== null;
    const shown = proposal !== null;
    epoch++;
    captured = proposal = null;
    if (shown) onChange([]);
    if (notify && had) onInvalidate(reason, shown);
  };
  const changed = records => {
    if (records.some(record => {
      const { target, type, attributeName: attr } = record;
      if (target === card && attr === 'data-composer-session') return true;
      if (target === editor || editor.contains(target)) return true;
      // A removal or replacement invalidates the lease even if the same node returns.
      return type === 'childList' && [...record.removedNodes, ...record.addedNodes].some(node => node.nodeType === 1
        && (node.matches('[data-composer-input]') || node.querySelector('[data-composer-input]')));
    })) clear('changed');
  };
  const observer = new view.MutationObserver(records => { changed(records); recheck(); });
  const valid = token => {
    changed(observer.takeRecords());
    const live = current();
    return token != null && token === captured && token.epoch === epoch && live?.id === token.id && live.rev === token.rev;
  };
  const recheck = () => {
    if (captured && !valid(captured)) clear('changed');
  };
  function capture() {
    changed(observer.takeRecords());
    const live = current();
    if (!live) return null;
    clear('changed');
    return captured = Object.freeze({ ...live, epoch });
  }
  function isCandidateVisible(index = 0) {
    const node = getCandidate(index);
    return node?.textContent === proposal?.texts[index] && card.contains(node) && isVisible(node)
      && node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1;
  }
  function accept(index) {
    const p = proposal;
    if (!p || !p.texts[index] || view.performance.now() >= p.until || !valid(p.token) || !isCandidateVisible(index)) return false;
    try {
      const span = inputActions.captureInsertion();
      if (span?.draftRev !== p.token.rev || span.start !== 0 || span.end !== 0
        || inputActions.insertText(p.texts[index], span) !== true) return false;
    } catch { return false; }
    clear('accepted', false);
    onAccept();
    return true;
  }
  const keydown = event => {
    if (event.defaultPrevented || !event.cancelable || event.isComposing || event.keyCode === 229 || event.repeat
      || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || (event.target !== editor && !editor.contains(event.target)) || doc.activeElement !== editor
      || !proposal || !valid(proposal.token) || !isCandidateVisible(0)) return;
    if (event.key === 'Tab' && accept(0)) event.preventDefault();
    else if (event.key === 'Escape') clear('dismissed');
  };
  const changedInput = () => clear('changed');
  const compositionStart = () => { composing = true; changedInput(); };
  const compositionEnd = () => { composing = false; changedInput(); };
  const visibility = () => { if (doc.visibilityState !== 'visible') clear('changed'); };
  observer.observe(card, { attributes: true, childList: true, characterData: true, subtree: true,
    attributeFilter: ['data-composer-session', 'data-composer-composing', 'contenteditable', 'aria-readonly', 'aria-disabled',
      'aria-expanded', 'aria-activedescendant', 'inert', 'hidden', 'data-composer-popup-open'] });
  card.addEventListener('keydown', keydown);
  editor.addEventListener('beforeinput', changedInput);
  editor.addEventListener('input', changedInput);
  editor.addEventListener('compositionstart', compositionStart);
  editor.addEventListener('compositionend', compositionEnd);
  doc.addEventListener('visibilitychange', visibility);
  return {
    capture, valid, recheck, accept, isCandidateVisible,
    show(texts, token, ttl = 30_000) {
      if (!valid(token) || !Array.isArray(texts) || !texts.length || texts.length > 3
        || texts.some(text => typeof text !== 'string' || !text.trim()) || !Number.isFinite(ttl) || ttl <= 0 || ttl > 30_000) return false;
      clearTimeout(timer);
      proposal = { token, texts: [...texts], until: view.performance.now() + ttl };
      timer = setTimeout(() => clear('expired'), ttl);
      onChange([...texts]);
      return true;
    },
    clear() { clear('changed', false); },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      card.removeEventListener('keydown', keydown);
      editor.removeEventListener('beforeinput', changedInput);
      editor.removeEventListener('input', changedInput);
      editor.removeEventListener('compositionstart', compositionStart);
      editor.removeEventListener('compositionend', compositionEnd);
      doc.removeEventListener('visibilitychange', visibility);
      clear('changed', false);
    },
  };
}

const DIAGNOSTICS = `${PACKAGE}.diagnostics`;
const COUNTERS = ['dispatched', 'shown', 'accepted', 'dismissed', 'expired'];
const REASONS = ['ineligible_turn', COMPOSER_SKIP, 'route_or_reasoning_unsupported',
  'generation_empty_or_failed', 'concurrency_busy', 'offer_expired'];
const diagnosticText = {
  en: {
    title: 'Suggestion diagnostics', window: 'Last {days} days (UTC)', refresh: 'Refresh',
    loading: 'Loading diagnostics…', error: 'Could not load diagnostics. Try refreshing.',
    unavailable: 'Local storage is unavailable. Counts may be incomplete or may not be saved.',
    summaryUnavailable: 'Diagnostic storage unavailable',
    summary: 'Last {days} days: {requests} request attempts · {shown} shown',
    privacy: 'Local, best-effort counts only. No conversation text, suggestions, or model names are stored. Request attempts are not a billing total.',
    dispatched: 'Model request attempts', shown: 'Shown', accepted: 'Accepted', dismissed: 'Dismissed', expired: 'Display expired',
    skips: 'Why suggestions were skipped', ineligible_turn: 'Ineligible turn', composer_unavailable: 'Composer unavailable',
    route_or_reasoning_unsupported: 'Model route or reasoning-off mode unavailable',
    generation_empty_or_failed: 'Generation empty or failed', concurrency_busy: 'Another request in progress', offer_expired: 'Offer expired',
  },
  zh: {
    title: '建议诊断', window: '近 {days} 天（按 UTC 日）', refresh: '刷新',
    loading: '正在读取诊断…', error: '无法读取诊断，请刷新重试。',
    unavailable: '本地统计存储不可用，计数可能不完整或无法保存。',
    summaryUnavailable: '诊断存储不可用',
    summary: '近 {days} 天：{requests} 次请求尝试 · {shown} 次展示',
    privacy: '仅在本地尽力统计，不保存对话正文、建议或模型名称。模型请求尝试次数不等于计费次数。',
    dispatched: '模型请求尝试', shown: '已展示', accepted: '已采纳', dismissed: '已关闭', expired: '展示过期',
    skips: '未出建议的原因', ineligible_turn: '回合不符合条件', composer_unavailable: '输入框未就绪',
    route_or_reasoning_unsupported: '模型路由或非思考模式不可用',
    generation_empty_or_failed: '没有生成建议或请求失败', concurrency_busy: '已有建议请求在进行', offer_expired: '触发机会过期',
  },
};

function installNextPromptClient(ctx, React) {
  const h = React.createElement;
  const remote = ctx.remote;
  const useEffect = React.useEffect;
  const useLayoutEffect = React.useLayoutEffect;
  const useMemo = React.useMemo;
  const useRef = React.useRef;
  const useState = React.useState;
  const t = ctx.locale.bind(DIAGNOSTICS);
  const subscribeLocale = fn => ctx.locale.subscribe(fn);
  const getLocale = () => ctx.locale.getSnapshot();
  const randomId = () => globalThis.crypto?.randomUUID?.()
    ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, mark => {
      const random = Math.random() * 16 | 0;
      const value = mark === 'x' ? random : (random & 0x3 | 0x8);
      return value.toString(16);
    });

  function Diagnostics({ view }) {
    const { active } = React.useSyncExternalStore(subscribeLocale, getLocale);
    const [request, setRequest] = useState(0);
    const [result, setResult] = useState(null);
    useEffect(() => {
      let live = true;
      void (async () => {
        let data;
        try {
          const envelope = await remote?.[SERVICE]?.summary?.();
          const value = envelope?.value;
          if (envelope?.ok === true && value?.windowDays === 30 && typeof value.available === 'boolean'
            && COUNTERS.every(key => nonNegative(value[key])) && REASONS.every(key => nonNegative(value.skipped?.[key]))) data = value;
        } catch { /* Only local, translated error text is rendered. */ }
        if (live) setResult({ request, data });
      })();
      return () => { live = false; };
    }, [request]);

    const current = result?.request === request ? result : null;
    const data = current?.data;
    const status = !current ? 'loading' : !data ? 'error' : !data.available ? 'unavailable' : null;
    const format = new Intl.NumberFormat(active).format;
    const secondary = 'var(--dsw-alias-label-secondary)';
    const border = '1px solid var(--dsw-alias-border-l1)';
    if (view === 'summary') return h('span', { role: 'status' }, status
      ? t(status === 'unavailable' ? 'summaryUnavailable' : status)
      : t('summary', { days: data.windowDays, requests: format(data.dispatched), shown: format(data.shown) }));

    return h('section', { 'aria-label': t('title'), style: {
      display: 'grid', gap: 12, lineHeight: 1.45, color: 'var(--dsw-alias-label-primary)',
    } },
    h('header', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
      h('div', null,
        h('h2', { style: { margin: 0, fontSize: 16 } }, t('title')),
        h('p', { style: { margin: '2px 0 0', fontSize: 13, color: secondary } }, t('window', { days: 30 }))),
      h('button', { type: 'button', onClick: () => setRequest(previous => previous + 1), style: {
        minHeight: 36, padding: '4px 12px', border, borderRadius: 6, font: 'inherit',
        color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', cursor: 'pointer',
      } }, t('refresh'))),
    status && h('p', { role: 'status', style: { margin: 0, color: secondary } }, t(status)),
    data && h('dl', { style: { margin: 0, display: 'grid', gap: 8,
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 8rem), 1fr))' } },
    COUNTERS.map(key => h('div', { key, style: { padding: '8px 10px', border, borderRadius: 6 } },
      h('dt', { style: { fontSize: 13, color: secondary } }, t(key)),
      h('dd', { style: { margin: 0, fontSize: 18, fontWeight: 600, fontVariantNumeric: 'tabular-nums' } }, format(data[key]))))),
    data && h('div', null,
      h('h3', { style: { margin: '0 0 4px', fontSize: 14 } }, t('skips')),
      h('dl', { style: { margin: 0 } }, REASONS.map(key => h('div', { key, style: {
        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, borderBottom: border, padding: '5px 0',
      } }, h('dt', null, t(key)), h('dd', { style: { margin: 0, fontVariantNumeric: 'tabular-nums' } }, format(data.skipped[key])))))),
    h('p', { style: { margin: 0, color: secondary, fontSize: 13 } }, t('privacy')));
  }

  function PromptOverlay(props) {
    const { sessionId, useInput, inputActions, useAccess, useSession } = props;
    const input = useInput?.(snapshot => snapshot);
    const canPrompt = typeof useAccess === 'function' ? useAccess('session/prompt') !== false : false;
    const turnBlocked = typeof useSession === 'function'
      ? useSession(snapshot => snapshot?.running === true || snapshot?.pendingInteraction === true)
      : false;
    const canPromptRef = useRef(canPrompt);
    canPromptRef.current = canPrompt;
    const turnBlockedRef = useRef(turnBlocked);
    turnBlockedRef.current = turnBlocked;
    const state = useRef(input);
    state.current = input;
    const root = useRef(null);
    const adapter = useRef(null);
    const stream = useRef(null);
    const lease = useRef(null);
    const composerId = useMemo(randomId, []);
    const [texts, setTexts] = useState([]);

    const call = (method, request) => {
      try {
        const fn = remote?.[SERVICE]?.[method];
        if (typeof fn !== 'function') return Promise.resolve(null);
        return Promise.resolve(fn(request)).catch(() => null);
      } catch { return Promise.resolve(null); }
    };
    const invalidate = (reason, shown) => {
      const current = lease.current;
      if (!current) return;
      lease.current = null;
      if (shown) void call('metric', { ...current, event: reason === 'accepted' ? 'accepted' : reason === 'expired' ? 'expired' : 'dismissed' });
      void call('invalidate', current);
    };
    const onAccept = () => {
      const current = lease.current;
      lease.current = null;
      if (current) void call('metric', { ...current, event: 'accepted' });
      setTexts([]);
    };
    const onChange = next => setTexts(Array.isArray(next) ? next.slice(0, 3) : []);

    const viewReady = () => {
      const node = root.current;
      const card = node?.closest?.('[data-composer-card]');
      const editor = card?.querySelector?.('[data-composer-input][contenteditable="true"]');
      const content = card?.closest?.('[data-conversation-content]');
      if (!node || !card || card.dataset.composerSession !== sessionId || !editor || !content
        || content.dataset.conversationVariant !== 'main' || content.dataset.contentPhase !== 'active'
        || content.dataset.conversationSession !== sessionId || editor.getClientRects().length === 0
        || !canPromptRef.current) return false;
      return true;
    };
    const eligibleView = () => viewReady() && !turnBlockedRef.current;

    useLayoutEffect(() => {
      if (!root.current || !sessionId || !inputActions) return undefined;
      let installed;
      let retryObserver;
      const tryInstall = () => {
        if (installed || !viewReady()) return;
        installed = installComposer({
          anchor: root.current,
          getSessionId: () => sessionId,
          getState: () => state.current,
          inputActions,
          getCandidate: index => root.current?.querySelector(`[data-next-prompt-candidate="${index}"]`),
          onInvalidate: invalidate,
          onAccept,
          onChange,
        });
        adapter.current = installed;
        if (installed) retryObserver?.disconnect();
      };
      tryInstall();
      if (!installed) {
        const Observer = root.current.ownerDocument?.defaultView?.MutationObserver;
        if (typeof Observer === 'function') {
          retryObserver = new Observer(tryInstall);
          retryObserver.observe(root.current.ownerDocument.body ?? root.current.ownerDocument, {
            attributes: true, childList: true, subtree: true,
          });
        }
      }
      return () => {
        retryObserver?.disconnect();
        installed?.dispose();
        if (adapter.current === installed) adapter.current = null;
      };
    }, [sessionId, inputActions, canPrompt]);

    const pendingOffer = useRef(null);
    const processOffer = async (frame, isActive = () => true) => {
      if (turnBlockedRef.current) {
        pendingOffer.current = frame;
        return;
      }
      if (!canPromptRef.current) {
        const revision = state.current?.draftRev;
        void call('invalidate', { sessionId, composerId, nonce: frame.nonce, endSeq: frame.endSeq,
          draftRev: nonNegative(revision) ? revision : 0 });
        return;
      }
      const local = adapter.current?.capture();
      if (!local || !eligibleView()) {
        const revision = local?.rev ?? state.current?.draftRev;
        void call('skip', { sessionId, composerId, nonce: frame.nonce, endSeq: frame.endSeq,
          draftRev: nonNegative(revision) ? revision : 0, reason: COMPOSER_SKIP });
        return;
      }
      const next = { sessionId, composerId, nonce: frame.nonce, endSeq: frame.endSeq, draftRev: local.rev };
      lease.current = next;
      const envelope = await call('start', next);
      if (!isActive() || !envelope?.ok || envelope.value?.status !== 'ok') return;
      const result = envelope.value;
      if (adapter.current?.show(result.candidates, local, result.ttlMs)) {
        void call('metric', { ...next, event: 'shown' });
      }
    };

    useEffect(() => {
      if (!sessionId || !inputActions) return undefined;
      const controller = new AbortController();
      let active = true;
      const run = async () => {
        try {
          const handle = remote?.[SERVICE]?.follow?.({ sessionId, composerId }, controller.signal);
          stream.current = handle;
          if (!handle) return;
          for await (const frame of handle) {
            if (!active || controller.signal.aborted) return;
            if (frame?.type === 'clear') {
              adapter.current?.clear();
              continue;
            }
            if (frame?.type !== 'offer' || typeof frame.nonce !== 'string' || !Number.isSafeInteger(frame.endSeq)) continue;
            await processOffer(frame, () => active && !controller.signal.aborted);
          }
        } catch { /* Disconnected Client: the Host will discard its lease. */ }
      };
      void run();
      return () => {
        active = false;
        controller.abort();
        pendingOffer.current = null;
        stream.current?.dispose?.();
        stream.current = null;
        adapter.current?.dispose();
        invalidate('changed', false);
      };
    }, [sessionId, inputActions, composerId]);

    useEffect(() => {
      if (turnBlockedRef.current || pendingOffer.current === null) return undefined;
      const frame = pendingOffer.current;
      pendingOffer.current = null;
      void processOffer(frame);
      return undefined;
    }, [turnBlocked]);

    const visible = texts.length > 0 && eligibleView();
    return h('div', {
      ref: root,
      'data-next-prompt-anchor': true,
      'aria-hidden': visible ? undefined : true,
      style: { display: visible ? 'block' : 'none', pointerEvents: visible ? 'auto' : 'none', position: 'relative', zIndex: 2 },
    }, visible && h('div', {
      role: 'status', 'aria-live': 'polite',
      style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4,
        maxWidth: 'min(100%, 560px)', padding: '7px 10px', borderRadius: 8,
        color: 'var(--dsw-alias-fg-secondary, #8a8f98)',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.06))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        fontSize: 13, lineHeight: 1.35 },
    }, texts.map((text, index) => index === 0
      ? h('span', { key: `${index}-${text}`, 'data-next-prompt-candidate': index, style: { display: 'block' } }, text)
      : h('button', { key: `${index}-${text}`, type: 'button', 'data-next-prompt-candidate': index,
        onClick: () => adapter.current?.accept(index),
        style: { pointerEvents: 'auto', border: 0, padding: 0, color: 'inherit', background: 'transparent', cursor: 'pointer', textAlign: 'left' } }, text))),
    );
  }

  ctx.effect(async () => {
    const unmount = await remote.$mount(contribution);
    let unregisterLocale;
    try {
      unregisterLocale = ctx.locale.register(DIAGNOSTICS, diagnosticText);
      ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
        name: 'conversation.input.overlay', id: 'next-prompt', order: 20,
      }, PromptOverlay));
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config', key: `${PACKAGE}#next-prompt`,
      }, Diagnostics));
    } catch (error) {
      unregisterLocale?.();
      await unmount();
      throw error;
    }
    return async () => { unregisterLocale(); await unmount(); };
  }, 'next-prompt.client');
}

    return { inject: ['slots', 'remote', 'locale'], apply(ctx) { installNextPromptClient(ctx, React); } };
  },
});