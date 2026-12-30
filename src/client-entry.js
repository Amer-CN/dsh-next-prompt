const SETTINGS_LOCALE = 'nextPromptSettings';
const SETTINGS_DICTIONARIES = {
  en: {
    summary: 'Choose whether to request next-message suggestions after a completed turn.',
    enabledLabel: 'Enable next-prompt suggestions',
    enabledDescription: 'When enabled, eligible completed turns may send an additional model request and incur provider charges.',
    loading: 'Loading the Host configuration…',
    unavailable: 'This configuration is not available in the current profile.',
    readOnly: 'This profile does not allow changing this setting.',
    saving: 'Saving…',
    saved: 'Saved.',
    saveUnconfirmed: 'The save result could not be confirmed. Check the setting before retrying.',
    saveFailed: 'The setting could not be saved. No change was applied.',
  },
  zh: {
    summary: '设置是否在一轮对话完成后请求下一句建议。',
    enabledLabel: '开启下一句建议',
    enabledDescription: '开启后，符合条件的已完成回合可能会额外发送模型请求并产生服务费用。',
    loading: '正在读取宿主配置…',
    unavailable: '当前 profile 未提供此配置。',
    readOnly: '当前 profile 不允许修改此设置。',
    saving: '正在保存…',
    saved: '已保存。',
    saveUnconfirmed: '无法确认保存结果。请先检查当前设置，再决定是否重试。',
    saveFailed: '设置保存失败，未应用更改。',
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
  const randomId = () => globalThis.crypto?.randomUUID?.()
    ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, mark => {
      const random = Math.random() * 16 | 0;
      const value = mark === 'x' ? random : (random & 0x3 | 0x8);
      return value.toString(16);
    });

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
      const local = adapter.current?.capture();
      if (!local || !eligibleView()) {
        void call('invalidate', { sessionId, composerId, nonce: frame.nonce, endSeq: frame.endSeq, draftRev: local?.rev ?? 0 });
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
    ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
      name: 'conversation.input.overlay', id: 'next-prompt', order: 20,
    }, PromptOverlay));
    return async () => { await unmount(); };
  }, 'next-prompt.client');

  ctx.effect(() => {
    const disposeLocale = ctx.locale.register(SETTINGS_LOCALE, SETTINGS_DICTIONARIES);
    const translate = ctx.locale.bind(SETTINGS_LOCALE);
    ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
      name: 'plugins.row.config', key: `${PACKAGE}#next-prompt`,
    }, createSettingsPanel(React, translate)));
    return () => { disposeLocale?.(); };
  }, 'next-prompt.settings');
}
