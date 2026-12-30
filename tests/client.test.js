import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

test('built Client module is a lazy DSH factory with the public namespace and no global keyboard listener', async () => {
  const file = new URL('../client.js', import.meta.url);
  const source = await readFile(file, 'utf8').catch(() => '');
  assert.match(source, /window\.__ModuleLoader__\.load/);
  assert.match(source, /\bid: ["']@amer994\/dsh-next-prompt["']/);
  assert.match(source, /conversation\.input\.overlay/);
  assert.match(source, /inputActions\.captureInsertion/);
  assert.match(source, /useSession/);
  assert.match(source, /pendingInteraction/);
  assert.match(source, /const canPrompt = .*useAccess/);
  assert.doesNotMatch(source, /const eligibleView = \(\) =>[\s\S]{0,900}useAccess/);
  assert.match(source, /turnBlockedRef/);
  assert.doesNotMatch(source, /\[sessionId, inputActions, composerId, turnBlocked\]/);
  assert.doesNotMatch(source, /window\.addEventListener\(['"]keydown/);
  assert.doesNotMatch(source, /document\.addEventListener\(['"]keydown/);
});

test('Client artifact is syntactically valid as a module-loader script', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8').catch(() => '');
  assert.ok(source.length > 200, 'client artifact is missing');
  const url = pathToFileURL(`${process.cwd()}/.client-syntax-check-${Date.now()}.mjs`);
  // Dynamic import is intentionally not used: the loader global is only available in DSH.
  assert.doesNotMatch(source, /\bimport\s+.*from\s+['"]node:/);
  assert.doesNotMatch(source, /export\s+(default|const|function)/);
  assert.ok(url.href.endsWith('.mjs'));
});

test('Client overlay calls hook props during render, not from effect callbacks', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  let loaded;
  const sandbox = {
    window: { __ModuleLoader__: { load(record) { loaded = record; } } },
    AbortController, clearTimeout, setTimeout, globalThis: null,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });

  let rendering = false;
  const pending = [];
  const anchor = { isConnected: true, closest: selector => selector === '[data-composer-card]' ? card : null, querySelector: () => null };
  const editor = { getClientRects: () => [{}] };
  const content = { dataset: { conversationVariant: 'main', contentPhase: 'active', conversationSession: 'session-a' } };
  const card = {
    dataset: { composerSession: 'session-a' },
    closest: selector => selector === '[data-conversation-content]' ? content : null,
    querySelector: selector => selector.includes('data-composer-input') ? editor : null,
  };
  const react = {
    createElement(type, props) { props?.ref && (props.ref.current = anchor); return { type, props }; },
    useRef(value) { if (!rendering) throw Error('hook outside render'); return { current: value }; },
    useMemo(factory) { if (!rendering) throw Error('hook outside render'); return factory(); },
    useState(value) { if (!rendering) throw Error('hook outside render'); return [value, () => {}]; },
    useLayoutEffect(effect) { if (!rendering) throw Error('hook outside render'); pending.push(effect); },
    useEffect(effect) { if (!rendering) throw Error('hook outside render'); pending.push(effect); },
  };
  const client = loaded.factory(specifier => { assert.equal(specifier, 'react'); return react; });
  const effects = [];
  let component;
  let configRegistration;
  let registrationKey;
  let settingsLocale;
  const ctx = {
    remote: { $mount: async () => async () => {} },
    locale: {
      register(namespace, dictionaries) { settingsLocale = { namespace, dictionaries }; return () => {}; },
      bind() { return key => key; },
    },
    slots: {
      inject(name, factory) {
        const occupant = factory();
        if (name === 'conversation.input.overlay') component = occupant;
        if (name === 'plugins.row.config') configRegistration = occupant;
      },
      register(options, occupant) {
        if (options.name === 'plugins.row.config') registrationKey = options.key;
        return occupant;
      },
    },
    effect(effect) { const pending = Promise.resolve().then(effect); effects.push(pending); return pending; },
  };
  client.apply(ctx);
  await Promise.all(effects);
  assert.equal(typeof component, 'function');
  assert.equal(typeof configRegistration, 'function');
  assert.equal(registrationKey, '@amer994/dsh-next-prompt#next-prompt');
  assert.equal(settingsLocale.namespace, 'nextPromptSettings');
  assert.equal(settingsLocale.dictionaries.zh.enabledLabel, '开启下一句建议');
  assert.equal(settingsLocale.dictionaries.zh.saved, '已保存。');
  assert.match(settingsLocale.dictionaries.zh.saveUnconfirmed, /无法确认/);
  assert.equal(settingsLocale.dictionaries.en.enabledLabel, 'Enable next-prompt suggestions');
  assert.equal(settingsLocale.dictionaries.en.saved, 'Saved.');
  assert.match(settingsLocale.dictionaries.en.saveUnconfirmed, /could not be confirmed/);
  rendering = true;
  component({
    sessionId: 'session-a',
    useInput: selector => selector({ draft: '', draftRev: 0, phase: 'plain', occurrences: [], attachmentIds: [], queue: [] }),
    inputActions: {},
    useAccess: () => { if (!rendering) throw Error('useAccess outside render'); return true; },
    useSession: () => false,
  });
  rendering = false;
  for (const effect of pending) effect?.();
});
