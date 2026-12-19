import React from 'react';
import ReactDOM from 'react-dom/client';
import { i18n, initI18n, resolveEffectiveLocale } from '@/lib/i18n';

import App from './App.tsx';

import './style.css';

void initI18n().finally(() => {
  document.documentElement.lang = resolveEffectiveLocale();
  document.title = i18n.t('sidepanel.pageTitle');

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
