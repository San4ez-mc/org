import { getCompany, getInstructions, getInstructionRecords } from '@/lib/api';
import CompanyHeader from '@/components/CompanyTabs';
import DriveTree from '@/components/DriveTree';

export const dynamic = 'force-dynamic';

export default async function InstructionsPage({ params, searchParams }: { params: { id: string }; searchParams: { post?: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  if (!company) return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Компанію не знайдено.</p>;
  const tree = await getInstructions(params.id).catch(() => []);
  const records = await getInstructionRecords(params.id).catch(() => []);
  const postName = new Map(company.orgUnits.map((u) => [u.id, u.name]));
  const names = (ids: string[]) => ids.map((id) => postName.get(id)).filter(Boolean).join(', ') || '—';
  const muted = { fontSize: 12, color: 'hsl(var(--muted-foreground))' } as const;
  const posts = company.orgUnits.filter((u) => u.type === 'POST');
  const selected = posts.find((p) => p.id === searchParams.post);
  const accessOf = (r: (typeof records)[number]) => (r.accessPostIds.length ? r.accessPostIds : r.postUnitId ? [r.postUnitId] : []);
  const shown = selected ? records.filter((r) => r.postUnitId === selected.id || accessOf(r).includes(selected.id)) : records;
  const chip = (active: boolean) => ({ fontSize: 12, padding: '5px 10px', borderRadius: 999, textDecoration: 'none', color: 'inherit', border: `1px solid ${active ? 'hsl(var(--primary))' : 'hsl(var(--border))'}`, background: active ? 'hsl(var(--muted))' : 'transparent' }) as const;

  return (
    <div>
      <CompanyHeader company={company} />
      <h2 style={{ fontSize: 16, fontWeight: 600, margin: '4px 0 6px' }}>Посадові інструкції</h2>
      <nav aria-label="Фільтр за посадою" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 12px', maxWidth: 900 }}>
        <a href={`/company/${params.id}/instructions`} style={chip(!selected)}>Усі посади</a>
        {posts.map((p) => <a key={p.id} href={`/company/${params.id}/instructions?post=${p.id}`} style={chip(selected?.id === p.id)}>{p.name}</a>)}
      </nav>

      {!shown.length && <p style={muted}>{selected ? 'Для цієї посади інструкцій ще немає.' : 'Інструкцій у системі ще немає.'}</p>}
      {shown.map((r) => (
        <details key={r.id} style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', padding: '10px 14px', maxWidth: 900, marginBottom: 8 }}>
          <summary style={{ cursor: 'pointer' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{r.title}</span>
            <div style={muted}>Доступна посадам: {names(accessOf(r))}</div>
            <div style={muted}>
              Де зберігається: {!r.body && r.driveDocId ? 'Google Drive' : 'в системі'} · {r.status === 'ACTIVE' ? 'діюча' : 'чернетка'}
              {r.source ? ` · джерело: ${r.source}` : ''}
            </div>
          </summary>
          {r.body ? (
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.5, margin: '10px 0 0' }}>{r.body}</pre>
          ) : r.driveDocId ? (
            <a href={`https://docs.google.com/document/d/${r.driveDocId}`} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>Відкрити на Drive</a>
          ) : null}
        </details>
      ))}

      {!selected && (
        <>
      <h3 style={{ fontSize: 14, fontWeight: 600, margin: '18px 0 6px' }}>Google Drive</h3>
      <p style={{ fontSize: 12.5, color: 'hsl(var(--muted-foreground))', marginBottom: 14 }}>
        Оригінали з Google Drive (Відділення побудови → Посадові інструкції). Клікни на інструкцію — відкриється на Drive.
      </p>

      <div style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', padding: 14, maxWidth: 720 }}>
        {tree.length ? <DriveTree nodes={tree} /> : <p style={{ fontSize: 13, color: 'hsl(var(--muted-foreground))' }}>Папку інструкцій ще не знайдено на Drive.</p>}
      </div>
        </>
      )}
    </div>
  );
}
