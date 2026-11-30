/** Welcome page, opened once on install (REQ-23). */
import { createRoot } from 'react-dom/client';
import { ToastProvider } from '../ui/components/Toast';
import { useApplyAppearance, useSettings } from '../ui/hooks';
import { t } from '../ui/i18n';
import { Welcome } from '../ui/welcome/Welcome';
import '../ui/styles/theme.css';
import '../ui/styles/views.css';

function App() {
  const [settings] = useSettings();
  useApplyAppearance(settings);
  return (
    <ToastProvider>
      <Welcome />
    </ToastProvider>
  );
}

document.title = t('wlDocTitle', 'Welcome to Tabula Rasa');
createRoot(document.getElementById('root')!).render(<App />);
