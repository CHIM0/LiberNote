import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.scss';

function OptionsApp() {
  return (
    <main>
      <h1>LiberNote 设置</h1>
      <p>当前版本优先保证本地笔记体验。更多设置将在后续版本提供。</p>
    </main>
  );
}

const rootElement = document.querySelector('#root');
if (rootElement === null) throw new Error('Options root element is missing');
createRoot(rootElement).render(
  <StrictMode>
    <OptionsApp />
  </StrictMode>,
);
