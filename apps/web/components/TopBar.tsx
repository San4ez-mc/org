'use client';
import { usePathname, useRouter } from 'next/navigation';
import { logout } from '@/app/auth-actions';
import ThemeToggle from '@/components/ThemeToggle';
import Icon from '@/components/Icon';
import type { Company } from '@/lib/api';

export default function TopBar({
  companies,
  user,
}: {
  companies: Company[];
  user?: { name: string; email: string } | null;
}) {
  const path = usePathname() || '/';
  const router = useRouter();
  const m = path.match(/^\/company\/([^/]+)/);
  const companyId = m?.[1];

  return (
    <header
      style={{
        position: 'sticky', top: 0, zIndex: 20, height: 44,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0 16px', borderBottom: '1px solid hsl(var(--border))',
        background: 'hsl(var(--card))',
      }}
    >
      <span className="app-name" style={{ fontWeight: 600, fontSize: 14 }}>Жива Орг.Платформа</span>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <ThemeToggle />
        <select
          value={companyId ?? ''}
          onChange={(e) => {
            const id = e.target.value;
            router.push(id ? `/company/${id}` : '/?all=1');
          }}
          title="Оберіть компанію"
          style={{
            background: 'hsl(var(--background))', color: 'inherit',
            border: '1px solid hsl(var(--border))', borderRadius: 8,
            padding: '5px 10px', fontSize: 12, maxWidth: 240,
          }}
        >
          <option value="">— усі компанії —</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>

        {/* Під ким сидиш. Без цього неможливо помітити, що вкладка тримає чужу
            сесію, — а саме так і виглядала плутанина з профілями. */}
        {user && (
          <span
            className="user-name"
            title={user.email || undefined}
            style={{
              fontSize: 12, color: 'hsl(var(--muted-foreground))',
              maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {user.name || user.email}
          </span>
        )}

        <form action={logout}>
          <button
            type="submit"
            title="Вийти"
            aria-label="Вийти"
            style={{
              background: 'transparent', color: 'hsl(var(--muted-foreground))',
              border: '1px solid hsl(var(--border))', borderRadius: 8,
              padding: '5px 12px', fontSize: 12, cursor: 'pointer',
            }}
          >
            <Icon name="logout" />
          </button>
        </form>
      </div>
    </header>
  );
}
