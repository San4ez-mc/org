'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

interface Item { icon: string; label: string; href: string; active: boolean }

export default function Sidebar({ isSuperadmin }: { isSuperadmin?: boolean }) {
  const path = usePathname() || '/';
  const m = path.match(/^\/company\/([^/]+)/);
  const companyId = m?.[1];

  // Глобальні пункти — видно завжди
  const globalItems: Item[] = [
    { icon: '🩺', label: 'Логи', href: '/logs', active: path === '/logs' },
    // Тихий канал: пункт існує лише для супер-адміна (Ф4).
    ...(isSuperadmin ? [{ icon: '🔒', label: 'Тихий канал', href: '/redflags', active: path === '/redflags' }] : []),
  ];

  // Пункти компанії — з'являються ЛИШЕ після вибору компанії
  const companyItems: Item[] = companyId
    ? [
        { icon: '🗂️', label: 'Орг.структура', href: `/company/${companyId}/structure`, active: path.endsWith('/structure') },
        { icon: '📄', label: 'Інструкції', href: `/company/${companyId}/instructions`, active: path.endsWith('/instructions') },
        { icon: '🧭', label: 'Матриця функцій', href: `/company/${companyId}/matrix`, active: path.endsWith('/matrix') },
        { icon: '🏠', label: 'Огляд', href: `/company/${companyId}/overview`, active: path.endsWith('/overview') },
        { icon: '📁', label: 'Папка', href: `/company/${companyId}/folder`, active: path.endsWith('/folder') },
        { icon: '📊', label: 'Дашборд', href: `/company/${companyId}/dashboard`, active: path.endsWith('/dashboard') },
        { icon: '⚙️', label: 'Процеси', href: `/company/${companyId}/processes`, active: path.includes('/processes') },
        { icon: '📈', label: 'Статистики', href: `/company/${companyId}/stats`, active: path.endsWith('/stats') },
        { icon: '⬆️', label: 'Імпорт', href: `/company/${companyId}/import`, active: path.endsWith('/import') },
        { icon: '📓', label: 'Журнал', href: `/company/${companyId}/journal`, active: path.endsWith('/journal') },
        { icon: '🔬', label: 'Діагностика', href: `/company/${companyId}/health`, active: path.endsWith('/health') },
      ]
    : [];

  // Згорнутий стан — зручність конкретного браузера, тому localStorage (і лише після монтування).
  const [open, setOpen] = useState(true);
  useEffect(() => {
    // На вузькому екрані меню стартує згорнутим, доки людина сама не вирішила інакше.
    try { const saved = localStorage.getItem('org_menu'); setOpen(saved ? saved !== 'closed' : window.innerWidth > 700); } catch { /* приватне вікно */ }
  }, []);
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem('org_menu', open ? 'closed' : 'open'); } catch { /* ignore */ }
  };
  const width = open ? 210 : 52;

  return (
    <nav
      style={{
        width, flex: `0 0 ${width}px`, borderRight: '1px solid hsl(var(--border))',
        background: 'hsl(var(--card))', padding: '8px 6px', boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column', gap: 2, transition: 'width 0.15s, flex-basis 0.15s',
      }}
    >
      <button
        onClick={toggle}
        title={open ? 'Згорнути меню' : 'Розгорнути меню'}
        aria-expanded={open}
        style={{
          alignSelf: open ? 'flex-end' : 'center', background: 'none', border: 'none', cursor: 'pointer',
          color: 'hsl(var(--muted-foreground))', fontSize: 14, padding: '4px 8px', marginBottom: 4,
        }}
      >
        {open ? '«' : '»'}
      </button>

      {companyItems.map((it) => <NavLink key={it.label} item={it} open={open} />)}

      {companyId && (
        <div style={{ borderTop: '1px solid hsl(var(--border))', margin: '6px 4px' }} />
      )}

      {globalItems.map((it) => <NavLink key={it.label} item={it} open={open} />)}
    </nav>
  );
}

function NavLink({ item, open }: { item: Item; open: boolean }) {
  return (
    <a href={item.href} title={item.label} style={{ textDecoration: 'none' }}>
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: open ? 'flex-start' : 'center', gap: 10,
          padding: open ? '7px 10px' : '7px 0', borderRadius: 8, whiteSpace: 'nowrap', overflow: 'hidden',
          background: item.active ? 'hsl(var(--muted))' : 'transparent',
          color: item.active ? 'hsl(var(--foreground))' : 'hsl(var(--muted-foreground))',
        }}
      >
        <span style={{ fontSize: 14, width: 18, textAlign: 'center', flex: '0 0 18px' }}>{item.icon}</span>
        {open && <span style={{ fontSize: 13, fontWeight: item.active ? 600 : 400 }}>{item.label}</span>}
      </div>
    </a>
  );
}
