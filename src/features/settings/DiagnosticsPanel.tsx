import { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { browserDiagnostics, clearBrowserDiagnostics } from '../../core/browserDiagnostics';
import { APP_VERSION } from '../../core/version';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { SettingsRow, messageOf } from './parts';

type Log = { available: boolean; error: string | null; text: string };

/** Shows the logs before anything can be saved, so nobody shares a file name they did not mean to. */
export function DiagnosticsPanel({ core = true }: { core?: boolean }) {
  const { t } = useTranslation();
  const desktop = isTauri();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [report, setReport] = useState<Record<string, Log> | null>(null),
    [shown, setShown] = useState(false);
  const open = () => {
    setShown(true);
    void load();
  };
  async function load() {
    setBusy(true);
    setError('');
    try {
      if (!desktop) {
        setReport({ browser: browserDiagnostics() });
        return;
      }
      const local = await invoke<Log>('diagnostic_logs');
      let server: Log = { available: false, error: t('diagnosticsCoreOffline'), text: '' };
      if (core) {
        try {
          server = await api<Log>('/diagnostics');
        } catch (e) {
          server.error = messageOf(e);
        }
      }
      setReport({ desktop: local, core: server });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (!report) return;
    const url = URL.createObjectURL(
      new Blob(
        [JSON.stringify({ version: APP_VERSION, exported_at: new Date().toISOString(), ...report }, null, 2)],
        { type: 'application/json' },
      ),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'galroon-diagnostics.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <SettingsRow
      id="diagnostics"
      title={t('diagnostics')}
      hint={t(desktop ? 'diagnosticsHint' : 'diagnosticsBrowserHint')}
    >
      <Button onClick={open}>{t('diagnosticsLoad')}</Button>
      {shown && (
        <Drawer
          wide
          title={t('diagnostics')}
          subtitle={t('diagnosticsReview')}
          onClose={() => setShown(false)}
          footer={
            <>
              {!desktop && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    clearBrowserDiagnostics();
                    setReport({ browser: browserDiagnostics() });
                  }}
                >
                  {t('diagnosticsClearBrowser')}
                </Button>
              )}
              <Button variant="primary" disabled={!report} onClick={download}>
                {t('diagnosticsExport')}
              </Button>
            </>
          }
        >
          {busy && <Skeleton className="skeleton-line" count={6} />}
          {error && <Notice tone="danger">{error}</Notice>}
          {report &&
            Object.entries(report).map(([name, log]) => (
              <section key={name} className="set-log">
                <h3>
                  {name === 'core'
                    ? 'Core'
                    : t(name === 'desktop' ? 'diagnosticsDesktop' : 'diagnosticsBrowser')}
                  {!log.available && <span className="set-tag warn">{t('diagnosticsUnavailable')}</span>}
                </h3>
                {log.error && <Notice tone="warn">{log.error}</Notice>}
                <pre tabIndex={0} aria-label={t('diagnostics')}>
                  {log.text || t('diagnosticsEmpty')}
                </pre>
              </section>
            ))}
        </Drawer>
      )}
    </SettingsRow>
  );
}
