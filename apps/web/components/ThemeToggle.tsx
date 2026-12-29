'use client';
import Icon from '@/components/Icon';

export default function ThemeToggle() {
  const toggle = () => {
    const root = document.documentElement;
    const light = root.getAttribute('data-theme') !== 'light';
    if (light) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
    try { localStorage.setItem('org_theme', light ? 'light' : 'dark'); } catch { /* приватне вікно */ }
  };
  return (
    <button type="button" onClick={toggle} title="Світла або темна тема" aria-label="Перемкнути світлу або темну тему" className="icon-btn">
      <Icon name="theme" />
    </button>
  );
}
