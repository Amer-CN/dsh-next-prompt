"""Chromium event tests of the shipped composer adapter; not DSH product UI tests."""
from pathlib import Path
import os
import unittest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHROMIUM = os.environ.get('NEXT_PROMPT_CHROMIUM')
HTML = '''<html><body><section data-composer-card data-composer-session="a">
<span id="anchor">Send a message</span><div id="editor" data-composer-input contenteditable="true" role="textbox"></div>
<button id="inside">Menu</button></section><button id="outside">Outside</button></body></html>'''

class ComposerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = sync_playwright().start()
        cls.browser = cls.p.chromium.launch(headless=True, executable_path=CHROMIUM)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.p.stop()

    def setUp(self):
        self.page = self.browser.new_page()
        self.page.set_content(HTML)
        file = ROOT / "src/composer.js"
        script = file.read_text(encoding="utf-8") if file.exists() else 'export function installComposer() { return null; }'
        self.page.add_script_tag(content=script.replace('export function installComposer', 'window.installComposer = function'))
        ready = self.page.evaluate('''() => {
          const anchor = document.querySelector('#anchor'), editor = document.querySelector('#editor');
          const state = { draft: '', draftRev: 0, phase: 'plain', occurrences: [], attachmentIds: [], queue: [] };
          const f = window.f = { state, editor, calls: 0, sends: 0, invalidations: 0, fail: false, accepted: 0, shown: false };
          f.adapter = window.installComposer({ anchor, getSessionId: () => 'a', getState: () => state,
            inputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: state.draftRev }),
              insertText: (text, span) => { if(f.fail || span.draftRev !== state.draftRev) return false;
                f.calls++; state.draft=text; state.draftRev++; editor.textContent=text; return true; },
              submit: () => f.sends++ }, onInvalidate: () => f.invalidations++, onAccept: () => f.accepted++,
              onChange: texts => { f.shown = texts.length > 0; anchor.textContent = texts[0] || 'Send a message'; } });
          f.show = () => { const context=f.adapter.capture(); return f.adapter.show(['运行回归测试'], context); };
          return !!f.adapter;
        }''')
        self.assertTrue(ready, 'Shipped composer adapter is not implemented')

    def tearDown(self):
        self.page.close()

    def test_tab_inserts_once_without_sending(self):
        self.assertTrue(self.page.evaluate('f.show()'))
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('[f.state.draft, f.calls, f.sends, f.accepted, document.activeElement.id]'), ['运行回归测试', 1, 0, 1, 'editor'])

    def test_failed_insert_leaves_tab_default(self):
        self.page.evaluate('f.show(); f.fail=true')
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('[f.calls, f.sends, document.activeElement.id]'), [0, 0, 'inside'])

    def test_host_prevented_key_and_open_menu_win(self):
        for mode in ['prevent', 'menu']:
            self.assertTrue(self.page.evaluate('f.show()'))
            self.page.evaluate('''mode => { if(mode==='prevent') f.editor.addEventListener('keydown', e=>e.preventDefault(), {once:true});
              else document.querySelector('#inside').setAttribute('aria-expanded','true'); }''', mode)
            self.page.locator('#editor').focus()
            self.page.keyboard.press('Tab')
            self.assertEqual(self.page.evaluate('f.calls'), 0)

    def test_whitespace_unknown_node_and_reference_fail_closed(self):
        for mutation in ["f.editor.textContent=' '", "f.editor.innerHTML='<span></span>'", "f.state.occurrences=[{}]", "f.state.attachmentIds=['x']", "f.state.queue=[{}]"]:
            self.page.evaluate("f.editor.replaceChildren(); f.state.occurrences=[]; f.state.attachmentIds=[]; f.state.queue=[]")
            self.page.evaluate(mutation)
            self.assertFalse(self.page.evaluate('f.show()'), mutation)

    def test_ime_and_modifiers_do_not_accept(self):
        self.page.evaluate("f.show(); f.editor.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))")
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)
        self.page.evaluate("f.editor.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})); f.show()")
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Shift+Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)

    def test_typing_before_result_and_a_b_a_invalidate_old_context(self):
        self.page.evaluate('window.old=f.adapter.capture()')
        self.page.locator('#editor').focus()
        self.page.keyboard.type('x')
        self.assertFalse(self.page.evaluate("f.adapter.show(['late'],old)"))
        self.page.evaluate("f.editor.replaceChildren(); f.state.draft=''; f.state.draftRev++; window.old=f.adapter.capture(); const c=f.editor.closest('section'); c.dataset.composerSession='b'; c.dataset.composerSession='a'")
        self.assertFalse(self.page.evaluate("f.adapter.show(['late'],old)"))

    def test_escape_hides_without_consuming_or_sending(self):
        self.page.evaluate('f.show()')
        self.page.locator('#editor').focus()
        prevented = self.page.evaluate("() => { const e=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}); f.editor.dispatchEvent(e); return e.defaultPrevented; }")
        self.assertFalse(prevented)
        self.assertEqual(self.page.evaluate('[f.shown,f.calls,f.sends]'), [False, 0, 0])

    def test_dispose_and_duplicate_editor_do_not_intercept(self):
        self.assertTrue(self.page.evaluate('f.show()'))
        self.page.evaluate('f.editor.after(f.editor.cloneNode()); f.editor.nextSibling.removeAttribute("id"); f.editor.focus()')
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)
        self.page.evaluate('f.editor.nextSibling.remove()')
        self.page.evaluate('f.show(); f.adapter.dispose()')
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)

    def test_candidate_has_to_remain_visible_to_accept(self):
        self.page.evaluate("f.show(); document.querySelector('#anchor').style.display='none'")
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)

    def test_visibility_fallback_without_check_visibility_api(self):
        self.page.evaluate('Element.prototype.checkVisibility = undefined')
        self.assertTrue(self.page.evaluate('f.show()'))
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 1)

    def test_lexical_single_empty_paragraph_and_expiry(self):
        self.page.evaluate('f.editor.innerHTML="<p><br></p>"')
        self.assertTrue(self.page.evaluate("f.adapter.show(['继续验证'],f.adapter.capture(),20)"))
        self.page.wait_for_function('!f.shown')
        self.page.locator('#editor').focus()
        self.page.keyboard.press('Tab')
        self.assertEqual(self.page.evaluate('f.calls'), 0)

    def test_built_client_keeps_live_follow_through_running_and_defers_offer(self):
        self.page.evaluate('f.adapter.dispose()')
        self.page.set_content('''<main data-conversation-content data-conversation-variant="main"
          data-content-phase="active" data-conversation-session="a">
          <section data-composer-card data-composer-session="a">
            <div data-composer-input contenteditable="true" style="min-height:24px"></div>
            <div id="client-anchor"></div>
          </section></main>''')
        self.page.evaluate('window.__ModuleLoader__ = {load(record) {window.clientRecord=record}}')
        self.page.add_script_tag(content=(ROOT / 'client.js').read_text(encoding='utf-8'))
        self.page.add_script_tag(content=(ROOT / 'tests/fixtures/client-lifecycle.js').read_text(encoding='utf-8'))
        self.page.evaluate('async () => { await clientLifecycle.ready; clientLifecycle.render(); }')
        self.assertEqual(self.page.evaluate('clientLifecycle.follows.length'), 1)
        self.page.evaluate('clientLifecycle.running=true; clientLifecycle.render()')
        self.assertEqual(self.page.evaluate('[clientLifecycle.follows.length,clientLifecycle.follows[0].signal.aborted]'), [1, False])
        self.page.evaluate("clientLifecycle.follows[0].push({type:'offer',nonce:'45e08640-a8b8-4f0e-b4ac-37eba6cb963d',endSeq:8})")
        self.assertEqual(self.page.evaluate('clientLifecycle.starts.length'), 0)
        self.page.evaluate('clientLifecycle.running=false; clientLifecycle.render()')
        self.page.wait_for_function('clientLifecycle.starts.length === 1')
        self.assertEqual(self.page.evaluate('clientLifecycle.follows.length'), 1)
        self.assertEqual(self.page.locator('[data-next-prompt-candidate="0"]').inner_text(), '继续运行回归测试')
        self.assertTrue(self.page.locator('[data-next-prompt-candidate="0"]').is_visible())
        self.assertEqual(self.page.evaluate('clientLifecycle.starts[0].endSeq'), 8)
        self.page.evaluate('clientLifecycle.dispose()')
        self.assertTrue(self.page.evaluate('clientLifecycle.follows[0].signal.aborted'))

    def test_built_client_recovers_after_permission_and_view_activate(self):
        self.page.evaluate('f.adapter.dispose()')
        self.page.set_content('''<main data-conversation-content data-conversation-variant="main"
          data-content-phase="inactive" data-conversation-session="a">
          <section data-composer-card data-composer-session="a">
            <div data-composer-input contenteditable="true" style="min-height:24px"></div>
            <div id="client-anchor"></div>
          </section></main>''')
        self.page.evaluate("Object.defineProperty(window.crypto, 'randomUUID', { value: undefined, configurable: true })")
        self.page.evaluate('window.__ModuleLoader__ = {load(record) {window.clientRecord=record}}')
        self.page.add_script_tag(content=(ROOT / 'client.js').read_text(encoding='utf-8'))
        self.page.add_script_tag(content=(ROOT / 'tests/fixtures/client-lifecycle.js').read_text(encoding='utf-8'))
        self.page.evaluate('clientLifecycle.allowed=false; clientLifecycle.render()')
        self.assertEqual(self.page.evaluate('clientLifecycle.follows.length'), 1)
        self.page.evaluate('''() => {
          clientLifecycle.allowed=true;
          document.querySelector('[data-conversation-content]').dataset.contentPhase='active';
          clientLifecycle.render();
          clientLifecycle.follows[0].push({type:'offer',nonce:'45e08640-a8b8-4f0e-b4ac-37eba6cb963d',endSeq:9});
        }''')
        self.page.wait_for_function('clientLifecycle.starts.length === 1')
        self.assertEqual(self.page.evaluate('clientLifecycle.follows.length'), 1)
        self.assertEqual(self.page.evaluate('clientLifecycle.starts[0].endSeq'), 9)
        self.assertTrue(self.page.evaluate("/^\\w{8}-\\w{4}-4\\w{3}-[89ab]\\w{3}-\\w{12}$/.test(clientLifecycle.starts[0].composerId)"))
        self.page.evaluate('clientLifecycle.dispose()')

if __name__ == '__main__':
    unittest.main(verbosity=2)
