import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Registered after load so it never competes with the first paint. Chrome will
// not offer to install the app on Android without a service worker carrying a
// fetch handler, which is what public/sw.js is there for; failing to register
// is not worth telling anybody about, the site works either way.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
