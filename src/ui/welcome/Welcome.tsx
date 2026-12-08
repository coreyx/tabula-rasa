/**
 * Welcome / onboarding (REQ-23): four short steps (save, find, organize, back up), a pin-the-extension hint, the
 * keyboard shortcuts, an import offer and an optional "Save my open tabs now". Never saves or closes tabs by itself.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { saveSettings } from '../../core/settings';
import { Icon, type IconName } from '../components/Icon';
import { t } from '../i18n';
import '../styles/views.css';
import { Button, buttonClass } from '../components/Button';

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

function useShortcuts() {
  const mod = isMac() ? '⌘' : 'Ctrl';
  const [keys, setKeys] = useState<Record<string, string>>({ 'save-all': `${mod}+Shift+1`, 'open-side-panel': `${mod}+Shift+2` });
  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => chrome.commands.getAll())
      .then((cmds) => {
        if (!alive) return;
        const next: Record<string, string> = {};
        for (const c of cmds) if (c.name) next[c.name] = c.shortcut ?? '';
        setKeys((k) => ({ ...k, ...next }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return { keys, mod };
}

const Kbd = ({ k }: { k: string }) => (k ? <kbd>{k}</kbd> : <span className="v-muted">{t('wlNotSet', 'not set')}</span>);

export function Welcome() {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const { keys, mod } = useShortcuts();
  const headRef = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);

  useEffect(() => {
    void saveSettings({ onboarded: true }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    headRef.current?.focus();
  }, [step]);

  const saveNow = async () => {
    setSaving(true);
    setStatus(t('wlSaving', 'Saving your tabs…'));
    try {
      const r = (await chrome.runtime.sendMessage({ type: 'save', mode: 'all' })) as { ok?: boolean; groupIds?: string[]; error?: string } | undefined;
      if (r && r.ok === false) setStatus(t('wlSaveFailed', 'Couldn’t save your tabs: $1', [r.error ?? '']));
      else if (r?.groupIds && !r.groupIds.length) setStatus(t('wlNothing', 'There were no other tabs in this window to save.'));
      else setStatus(t('wlSaved', 'Saved! Your tabs are waiting in Tabula Rasa.'));
    } catch (e) {
      setStatus(t('wlSaveFailed', 'Couldn’t save your tabs: $1', [e instanceof Error ? e.message : String(e)]));
    } finally {
      setSaving(false);
    }
  };

  const steps: { id: string; icon: IconName; title: string; body: ReactNode }[] = [
    {
      id: 'save',
      icon: 'save',
      title: t('wlStepSave', 'Save your tabs'),
      body: (
        <>
          <p>
            {t('wlSave1', 'Click the Tabula Rasa button in the toolbar to choose what to save, or press')} <Kbd k={keys['save-all']} />{' '}
            {t('wlSave2', 'to save every tab in the window into a new, dated group and close them, so your browser is clear again.')}
          </p>
          <p>{t('wlSave3', 'Right-click a page or a tab for more: just this tab, the tabs to the left or right, a tab group, or every window.')}</p>
          <div className="wl-tip">
            <Icon name="help" />
            <p>
              <strong>{t('wlPinHead', 'Pin Tabula Rasa so it’s always one click away.')}</strong>{' '}
              {t('wlPinBody', 'Click the puzzle-piece Extensions button at the top right of Chrome, then the pin next to Tabula Rasa.')}
            </p>
          </div>
          <div className="wl-demo">
            <Button variant="primary" disabled={saving} onClick={() => void saveNow()}>
              <Icon name="save" /> {t('wlSaveNow', 'Save my open tabs now')}
            </Button>
            <span className="v-muted">{t('wlSaveNowHint', 'Optional. Saves and closes the other tabs in this window.')}</span>
          </div>
        </>
      ),
    },
    {
      id: 'find',
      icon: 'search',
      title: t('wlStepFind', 'Find anything'),
      body: (
        <>
          <p>{t('wlFind1', 'Search titles, links and notes as you type. Press / to jump to the search box.')}</p>
          <p>
            {t('wlFind2', 'Press')} <kbd>{mod}+K</kbd> {t('wlFind3', 'for the command palette, or type')}{' '}
            {/* The address-bar keyword from the manifest; it is typed literally, so it is not translated. */}
            {/* eslint-disable-next-line local/no-literal-ui-text */}
            <kbd>tr</kbd>{' '}
            {t('wlFind4', 'and a space in the address bar to search your saved tabs from anywhere.')}
          </p>
          <p>
            {t('wlFind5', 'Open the side panel with')} <Kbd k={keys['open-side-panel']} /> {t('wlFind6', 'to keep your saved tabs next to the page you’re reading.')}
          </p>
        </>
      ),
    },
    {
      id: 'organize',
      icon: 'folder',
      title: t('wlStepOrganize', 'Organize your way'),
      body: (
        <>
          <p>{t('wlOrg1', 'Make folders inside folders, then drag groups and tabs where you want them. Double-click any name to rename it.')}</p>
          <p>{t('wlOrg2', 'Add tags, notes and stars, lock groups you want to keep, and set up rules that file new tabs into folders for you.')}</p>
          <p>
            {t('wlOrg3', 'Made a mistake? Press')} <kbd>{mod}+Z</kbd> {t('wlOrg4', 'to undo it.')}
          </p>
        </>
      ),
    },
    {
      id: 'backup',
      icon: 'backup',
      title: t('wlStepBackup', 'Never lose a tab'),
      body: (
        <>
          <p>{t('wlBk1', 'Tabula Rasa takes snapshots of your library automatically and keeps a small copy in your browser’s sync storage. You can also save backup files to your Downloads folder.')}</p>
          <p>{t('wlBk2', 'Nothing leaves your computer without your permission: no account, no tracking.')}</p>
          <div className="wl-tip">
            <Icon name="upload" />
            <p>
              <strong>{t('wlImportHead', 'Coming from another tab saver?')}</strong>{' '}
              {t('wlImportBody', 'Import its export file, or a list of links, and pick up where you left off.')}{' '}
              <a href="dashboard.html#/import">{t('wlImportLink', 'Import your tabs')}</a>
            </p>
          </div>
        </>
      ),
    },
  ];

  const cur = steps[step];
  const last = step === steps.length - 1;

  return (
    <div className="standalone wl">
      <main className="wl-main">
        <header className="wl-head">
          <p className="wl-kicker">{t('wlKicker', 'Welcome to')}</p>
          <h1 className="wl-title">{t('wlName', 'Tabula Rasa')}</h1>
          <p className="v-sub">{t('wlTagline', 'Save your tabs, clear your browser, and find them again whenever you need them.')}</p>
        </header>

        <nav aria-label={t('wlStepsLabel', 'Steps')}>
          <ol className="wl-steps">
            {steps.map((s, i) => (
              <li key={s.id}>
                <button type="button" className={'wl-step' + (i === step ? ' on' : '')} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)}>
                  <span className="wl-step-n" aria-hidden="true">
                    {i + 1}
                  </span>
                  {s.title}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <section className="wl-card" aria-labelledby="wl-step-title">
          <p className="wl-count">{t('wlStepOf', 'Step $1 of $2', [step + 1, steps.length])}</p>
          <h2 id="wl-step-title" className="wl-step-title" ref={headRef} tabIndex={-1}>
            <Icon name={cur.icon} size={22} /> {cur.title}
          </h2>
          <div className="wl-body">{cur.body}</div>
          <div className="wl-nav">
            <Button disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
              {t('wlBack', 'Back')}
            </Button>
            {last ? (
              <a className={buttonClass('primary')} href="dashboard.html">
                {t('wlOpen', 'Open Tabula Rasa')}
              </a>
            ) : (
              <Button variant="primary" onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}>
                {t('wlNext', 'Next')}
              </Button>
            )}
          </div>
        </section>

        <p className="wl-status" role="status" aria-live="polite">
          {status}
        </p>

        <footer className="wl-foot">
          <a href="dashboard.html">{t('wlSkip', 'Skip the tour')}</a>
        </footer>
      </main>
    </div>
  );
}
