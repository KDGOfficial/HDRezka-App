import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installMobileBridgeIfNeeded } from '../mobile/mobileApi';
import './styles/globals.css';

// On Android (Capacitor) or mobile WebView, install the native mobile API bridge before React mounts
installMobileBridgeIfNeeded();

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
