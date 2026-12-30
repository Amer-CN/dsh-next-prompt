/** Build the Plugin Manager row-config view over DSH's ConfigPageForm. */
export function createSettingsPanel(React, translate) {
  const h = React.createElement;
  return function NextPromptSettingsPanel({ view, form }) {
    const [saveStatus, setSaveStatus] = React.useState(null);
    const saving = saveStatus === 'saving';
    const snapshot = form?.state;
    const enabled = snapshot?.value?.enabled === true;
    const writable = snapshot?.status === 'ready' && snapshot.writable === true
      && Number.isSafeInteger(snapshot.revision) && typeof form?.mutate === 'function';

    const onChange = async event => {
      const next = event?.currentTarget?.checked === true;
      if (!writable || saving) return;
      setSaveStatus('saving');
      try {
        const accepted = await form.mutate([{ op: 'set', path: ['enabled'], value: next }], snapshot.revision);
        setSaveStatus(accepted ? 'saved' : 'saveFailed');
      } catch {
        setSaveStatus('saveUnconfirmed');
      }
    };

    if (view === 'summary') return h('span', null, translate('summary'));

    const availability = writable ? null
      : snapshot?.status === 'ready' && snapshot.writable !== true ? 'readOnly'
        : snapshot?.status === 'loading' ? 'loading' : 'unavailable';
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
      availability === null ? null : h('p', { role: 'status' }, translate(availability)),
      saveStatus === null ? null : h('p', {
        role: saving || saveStatus === 'saved' ? 'status' : 'alert',
      }, translate(saveStatus)),
    );
  };
}
