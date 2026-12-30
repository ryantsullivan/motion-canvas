import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@canvas/design/styles.css';
import './canvas.css';
import './review/review.css';
import './views.css';
import { keepTheme } from '@canvas/design';
import { App } from './App';
import { Mishap } from './Mishap';

keepTheme();
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Mishap>
        <App />
      </Mishap>
    </StrictMode>,
  );
}
