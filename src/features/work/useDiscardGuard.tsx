import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

/**
 * Closing an editor with unsaved changes asks first, in the place of its own buttons. Give `close` to the drawer
 * and render `footer(buttons)` as its footer.
 */
export function useDiscardGuard(dirty: boolean, onClose: () => void) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  return {
    close: () => (dirty && !asking ? setAsking(true) : onClose()),
    footer: (buttons: ReactNode) =>
      asking && dirty ? (
        <>
          <span className="footer-note" role="alert">
            {t('discardQuestion')}
          </span>
          <Button onClick={() => setAsking(false)}>{t('discardKeep')}</Button>
          <Button variant="danger" onClick={onClose}>
            {t('discardConfirm')}
          </Button>
        </>
      ) : (
        buttons
      ),
  };
}
