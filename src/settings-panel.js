/** Build the Plugin Manager row-config view over DSH's ConfigPageForm. */
export function createSettingsPanel(React, translate) {
  const h = React.createElement;
  return function NextPromptSettingsPanel({ view, form }) {
    const [saving, setSaving] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const [saved, setSaved] = React.useState(false);
    const snapshot = form?.state;
    const enabled = snapshot?.value?.enabled === true;
    const writable = snapshot?.status === 'ready' && snapshot.writable === true
      && Number.isSafeInteger(snapshot.revision) && typeof form?.mutate === 'function';

    const onChange = async event => {
      const next = event?.currentTarget?.checked === true;
      if (!writable || saving) return;
      setSaving(true);
      setFailed(false);
      setSaved(false);
      try {
        if (!await form.mutate([{ op: 'set', path: ['enabled'], value: next }], snapshot.revision)) setFailed(true);
        else setSaved(true);
      } catch {
        setFailed(true);
      } finally {
        setSaving(false);
      }
    };

    if (view === 'summary') return h('span', null, translate('summary'));

    const status = snapshot?.status === 'loading' ? translate('loading')
      : snapshot?.status === 'unavailable' ? translate('unavailable')
        : snapshot?.status === 'ready' && snapshot.writable !== true ? translate('readOnly') : null;
    return h('section', { 'data-next-prompt-settings': true },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, cursor: writable ? 'pointer' : 'not-allowed' } },
        h('input', {
          type: 'checkbox',
          checked: enabled,
          disabled: !writable || saving,
          onChange,
          'aria-describedby': 'next-prompt-enabled-description',
        }),
        h('span', null, translate('enabledLabel')),
      ),
      h('p', { id: 'next-prompt-enabled-description' }, translate('enabledDescription')),
      saving ? h('p', { role: 'status' }, translate('saving')) : null,
      status === null ? null : h('p', { role: 'status' }, status),
      saved ? h('p', { role: 'status' }, translate('saved')) : null,
      failed ? h('p', { role: 'alert' }, translate('saveFailed')) : null,
    );
  };
}
