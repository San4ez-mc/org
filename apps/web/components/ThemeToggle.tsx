'use client';
import Icon from '@/components/Icon';

export default function ThemeToggle() {
  const toggle = () => {
    const dark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem('org_theme', dark ? 'dark' : 'light'); } catch { /* приватне вікно */ }
  };
  return (
    <button type="button" onClick={toggle} title="Світла або темна тема" aria-label="Перемкнути світлу або темну тему" className="icon-btn">
      <Icon name="theme" />
    </button>
  );
}
