import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isTestSite } from './firebase';
import { LanguageProvider } from './utils/LanguageContext';
import { DialogProvider } from './utils/DialogContext';
import { isDemo } from './utils/demo';

// The sample company is its own file, so nobody else downloads it
const DemoApp = React.lazy(() => import('./demo/DemoApp'));

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <LanguageProvider>
      <DialogProvider>
        {isTestSite && <div className="fixed bottom-24 end-3 z-[300] rounded-full bg-[#ff6b4a] px-4 py-2 text-sm font-bold text-[#0d213b] pointer-events-none print:hidden">TEST · تجربة</div>}
        {isDemo ? <React.Suspense fallback={null}><DemoApp /></React.Suspense> : <App />}
      </DialogProvider>
    </LanguageProvider>
  </React.StrictMode>
);
