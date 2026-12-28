/** Card-local bridge. The adapter never owns the draft, focus, or submission. */
export function installComposer({ anchor, getSessionId, getState, inputActions,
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
