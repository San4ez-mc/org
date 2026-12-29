import { getCompany, getChanges, type Change } from '@/lib/api';
import CompanyHeader from '@/components/CompanyTabs';

export const dynamic = 'force-dynamic';

const KINDS: Record<string, string> = { instruction: 'Інструкції', process: 'Процеси', structure: 'Орг.структура', org: 'Орг.структура' };
const FILTERS = [['', 'Усе'], ['instruction', 'Інструкції'], ['process', 'Процеси'], ['structure', 'Орг.структура']];

export default async function JournalPage({ params, searchParams }: { params: { id: string }; searchParams: { entity?: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  const changes = await getChanges(params.id).catch(() => [] as Change[]);
  if (!company) return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Не вдалось завантажити журнал.</p>;

  const entity = searchParams.entity ?? '';
  const shown = changes.filter((c) => !entity || KINDS[c.entity] === KINDS[entity]);
  const muted = { color: 'hsl(var(--muted-foreground))' } as const;
  const th = { textAlign: 'left', fontSize: 12, fontWeight: 600, ...muted, padding: '8px 16px' } as const;
  const td = { padding: '8px 16px', borderTop: '1px solid hsl(var(--border))', verticalAlign: 'top' } as const;

  return (
    <div>
      <CompanyHeader company={company} />
      <h1 style={{ margin: '8px 0 16px' }}>Журнал змін</h1>
      <nav aria-label="Фільтр журналу" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        {FILTERS.map(([key, label]) => (
          <a key={key} href={key ? `?entity=${key}` : '?'} aria-current={entity === key ? 'page' : undefined}
            style={{ padding: '8px 16px', borderRadius: 999, textDecoration: 'none', border: `1px solid hsl(var(${entity === key ? '--primary' : '--border'}))`, fontWeight: entity === key ? 600 : 400 }}>{label}</a>
        ))}
      </nav>

      <div style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', overflow: 'auto' }}>
        <table className="cards" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr><th style={th}>Дата</th><th style={th}>Розділ</th><th style={th}>Що змінилось</th><th style={th}>Автор</th></tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id}>
                <td style={{ ...td, ...muted, whiteSpace: 'nowrap' }}>{new Date(c.createdAt).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</td>
                <td style={td} data-label="Розділ">{KINDS[c.entity] ?? c.entity}</td>
                <td style={td} data-label="Що змінилось">{c.summary}</td>
                <td style={{ ...td, ...muted }} data-label="Автор">{c.author ?? '—'}</td>
              </tr>
            ))}
            {!shown.length && <tr><td style={{ ...td, ...muted }} colSpan={4}>Змін ще немає.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
