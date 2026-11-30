/** Toolbar popup page (shown when the toolbar click is set to "popup"). */
import { createRoot } from 'react-dom/client';
import { MenuProvider } from '../ui/components/Menu';
import { ToastProvider } from '../ui/components/Toast';
import { useApplyAppearance, useSettings } from '../ui/hooks';
import { t } from '../ui/i18n';
import { Popup } from '../ui/popup/Popup';
import '../ui/styles/theme.css';
import '../ui/styles/views.css';

function App() {
  const [settings] = useSettings();
  useApplyAppearance(settings);
  return (
    <ToastProvider>
      <MenuProvider>
        <Popup />
      </MenuProvider>
    </ToastProvider>
  );
}

document.title = t('ppName', 'Tabula Rasa');
createRoot(document.getElementById('root')!).render(<App />);
