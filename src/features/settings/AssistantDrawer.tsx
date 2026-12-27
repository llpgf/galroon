import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import {
  asked,
  PRESETS,
  SCOPES,
  ticked,
  type Assistant,
  type AssistantPermission,
  type Rights,
} from './assistants';
import { CopyButton, messageOf, Switch } from './parts';

type Created = Rights & { code: string; expires: number; name: string; pairing_string?: string };

/** Chooses what an assistant may do: a new one, which then gets a pairing code, or one that is paired. */
export function AssistantDrawer({
  assistant,
  now,
  onSaved,
  onClose,
}: {
  assistant?: Assistant;
  /** Seconds, ticking, for the countdown. */
  now: number;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(''),
    [rights, setRights] = useState<Rights>(assistant ?? ticked(PRESETS.suggest)),
    [pair, setPair] = useState<Created | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { permission, scopes } = rights;
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      if (assistant)
        await api(`/access/assistants/${encodeURIComponent(assistant.id)}/permission`, asked(rights));
      else setPair(await api<Created>('/access/assistants/pairing', { name: name.trim(), ...asked(rights) }));
      await onSaved();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const seconds = pair ? Math.max(0, Math.ceil(pair.expires - now)) : 0;
  const command = pair && `galroon-mcp pair "${pair.pairing_string ?? pair.code}"`;
  return (
    <Drawer
      title={assistant ? t('assistantPermissionOf', { name: assistant.name }) : t('pairAssistant')}
      subtitle={pair?.name}
      onClose={onClose}
      footer={
        pair ? (
          <Button variant="primary" onClick={onClose}>
            {t('done')}
          </Button>
        ) : (
          <Button
            type="submit"
            form="assistant"
            variant="primary"
            loading={busy}
            disabled={!assistant && !name.trim()}
          >
            {t(assistant ? 'save' : 'createPairCode')}
          </Button>
        )
      }
    >
      {command ? (
        seconds > 0 ? (
          <div className="pair-code" role="status">
            <p>{t('assistantPairRun')}</p>
            <strong>{pair.code}</strong>
            <span>{t('pairExpires', { seconds })}</span>
            <div className="pair-string">
              <code>{command}</code>
              <CopyButton text={command} label={t('copyCommand')} onError={setError} />
              <small>{t('assistantPairNext')}</small>
            </div>
          </div>
        ) : (
          <Notice tone="warn">{t('pairExpired')}</Notice>
        )
      ) : (
        <form
          id="assistant"
          className="set-form"
          onSubmit={e => {
            e.preventDefault();
            void save();
          }}
        >
          {!assistant && (
            <label>
              {t('assistantName')}
              <input
                value={name}
                maxLength={80}
                disabled={busy}
                placeholder={t('assistantNameExample')}
                onChange={e => setName(e.target.value)}
              />
            </label>
          )}
          <label>
            {t('assistantPreset')}
            <select
              value={permission}
              disabled={busy}
              aria-describedby="assistant-preset-hint"
              onChange={e => {
                const wanted = e.target.value as AssistantPermission;
                if (wanted === 'bypass') setRights({ permission: 'bypass', scopes: null });
                else if (wanted !== 'custom') setRights(ticked(PRESETS[wanted]));
              }}
            >
              {(['read', 'suggest', 'auto'] as const).map(p => (
                <option key={p} value={p}>
                  {t(`permission_${p}`)}
                </option>
              ))}
              {/* Reached by the switches below, not chosen. */}
              {permission === 'custom' && <option value="custom">{t('permission_custom')}</option>}
              <option value="bypass">{t('permission_bypass')}</option>
            </select>
            <small id="assistant-preset-hint">{t('assistantAlwaysReads')}</small>
          </label>
          {scopes ? (
            <>
              {(['confirm', 'change'] as const).map(group => (
                <fieldset key={group} className="set-scopes" disabled={busy}>
                  <legend>{t('scopes_' + group)}</legend>
                  {SCOPES[group].map(scope => (
                    <label key={scope}>
                      <span>
                        <strong>{t('scope_' + scope)}</strong>
                        <small>{t('scopeHint_' + scope)}</small>
                      </span>
                      <Switch
                        checked={scopes.includes(scope)}
                        onChange={on =>
                          setRights(ticked(on ? [...scopes, scope] : scopes.filter(s => s !== scope)))
                        }
                      />
                    </label>
                  ))}
                </fieldset>
              ))}
              <p className="hint">{t('assistantNever')}</p>
            </>
          ) : (
            <Notice tone="warn">{t('assistantFullAccess')}</Notice>
          )}
        </form>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
