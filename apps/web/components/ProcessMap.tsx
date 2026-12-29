import type { OrgUnit, Member, ProcessStep } from '@/lib/api';
import PersonIcon from '@/components/PersonIcon';

/** Намальований процес: кроки зверху вниз, посада й виконавець беруться з оргструктури зараз. */
export default function ProcessMap({ companyId, steps, units, members }: { companyId: string; steps: ProcessStep[]; units: OrgUnit[]; members: Member[] }) {
  if (!steps.length) return null;
  const node = { width: 'min(560px, 100%)', boxSizing: 'border-box', background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 12, padding: '12px 16px' } as const;
  const arrow = <div aria-hidden style={{ width: 2, height: 18, background: 'hsl(var(--border))' }} />;
  const cap = (text: string) => <div style={{ fontSize: 12, padding: '4px 14px', borderRadius: 999, border: '1px solid hsl(var(--border))', color: 'hsl(var(--muted-foreground))' }}>{text}</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 20 }}>
      {cap('Початок')}
      {steps.map((s, i) => {
        const post = units.find((u) => u.type === 'POST' && (u.id === s.postUnitId || u.name === s.postTitle));
        const who = post ? members.filter((m) => m.posts.some((p) => p.postUnitId === post.id)) : [];
        return (
          <div key={i} style={{ display: 'contents' }}>
            {arrow}
            <div style={{ ...node, borderLeft: `3px solid ${who.length ? '#6bbf72' : '#d6b84f'}` }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{i + 1}. {s.action}</div>
              {s.result && <div style={{ fontSize: 12.5, color: 'hsl(var(--muted-foreground))', marginTop: 3 }}>Результат: {s.result}</div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 7, fontSize: 12 }}>
                {post ? <a href={`/company/${companyId}/instructions?post=${post.id}`} style={{ color: 'inherit', fontWeight: 600 }}>{post.name}</a> : <span>{s.postTitle || 'посаду не вказано'}</span>}
                {who.length ? who.map((m) => (
                  <span key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'hsl(var(--muted-foreground))' }}><PersonIcon agent={m.isAgent} /> {m.firstName}</span>
                )) : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'hsl(var(--muted-foreground))' }}><PersonIcon vacant /> відповідального поки немає</span>}
              </div>
            </div>
          </div>
        );
      })}
      {arrow}
      {cap('Кінець')}
    </div>
  );
}
