'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Icon, { type IconName } from '@/components/Icon';

interface Item { icon: IconName; label: string; href: string; active: boolean }

export default function Sidebar({ isSuperadmin }: { isSuperadmin?: boolean }) {
  const path = usePathname() || '/';
  const companyId = path.match(/^\/company\/([^/]+)/)?.[1];
  const page = (icon: IconName, label: string, slug: string): Item => ({ icon, label, href: `/company/${companyId}/${slug}`, active: path.includes(`/${slug}`) });

  const groups: { title: string; items: Item[] }[] = [
    { title: 'Робота', items: companyId ? [page('structure', 'Орг.структура', 'structure'), page('doc', 'Інструкції', 'instructions'), page('matrix', 'Матриця функцій', 'matrix'), page('process', 'Процеси', 'processes')] : [] },
    { title: 'Дані', items: companyId ? [page('stats', 'Статистики', 'stats'), page('dashboard', 'Дашборд', 'dashboard'), page('home', 'Огляд', 'overview')] : [] },
    {
      title: 'Сервіс',
      items: [
        ...(companyId ? [page('upload', 'Імпорт', 'import'), page('journal', 'Журнал', 'journal'), page('health', 'Діагностика', 'health'), page('folder', 'Папка', 'folder')] : []),
        { icon: 'logs', label: 'Логи', href: '/logs', active: path === '/logs' },
        // Тихий канал: пункт існує лише для супер-адміна (Ф4).
        ...(isSuperadmin ? [{ icon: 'lock' as const, label: 'Тихий канал', href: '/redflags', active: path === '/redflags' }] : []),
      ],
    },
  ];

  // На компʼютері меню згортається до значків; на телефоні ховається й відкривається кнопкою.
  const [open, setOpen] = useState(true);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    try { setOpen(localStorage.getItem('org_menu') !== 'closed'); } catch { /* приватне вікно */ }
  }, []);
  useEffect(() => { setDrawer(false); }, [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem('org_menu', open ? 'closed' : 'open'); } catch { /* ignore */ }
  };

  return (
    <>
      <button type="button" className="menu-fab" aria-label="Меню" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Icon name="menu" size={22} /></button>
      <nav className={`side${open ? '' : ' side-rail'}${drawer ? ' side-open' : ''}`} aria-label="Головне меню">
        <button type="button" className="side-collapse" onClick={toggle} title={open ? 'Згорнути меню' : 'Розгорнути меню'} aria-label={open ? 'Згорнути меню' : 'Розгорнути меню'}>{open ? '«' : '»'}</button>
        {groups.filter((g) => g.items.length).map((g) => (
          <div key={g.title} className="side-group">
            <div className="side-title">{g.title}</div>
            {g.items.map((it) => (
              <a key={it.label} href={it.href} title={it.label} aria-current={it.active ? 'page' : undefined} className="side-link">
                <Icon name={it.icon} />
                <span className="side-label">{it.label}</span>
              </a>
            ))}
          </div>
        ))}
      </nav>
    </>
  );
}
