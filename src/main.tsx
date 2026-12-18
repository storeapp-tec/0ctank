import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Apply saved theme before first render to prevent a light/dark flash.
try {
  if (window.localStorage.getItem('0ctank_theme_v1') === 'dark') {
    document.documentElement.classList.add('dark');
  }
} catch {
  // Ignore storage access errors.
}

// Tier 1 client-side quota and auth listener for auto-provisioned Maps key.
const win = window as unknown as { gm_authFailure?: () => void };
win.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

createRoot(document.getElementById('root')!).render(<App />);
