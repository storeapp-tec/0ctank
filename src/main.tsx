import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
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

createRoot(document.getElementById('root')!).render(<App />);
