'use client';
import { useState, useTransition } from 'react';
import type { FunctionRow } from '@/lib/api';
import { addFunction, updateFunction, deleteFunction } from '@/app/company/[id]/actions';
import Dialog, { type DialogSpec } from '@/components/Dialog';
import PersonIcon from '@/components/PersonIcon';

export default function FunctionMatrix({ companyId, rows, posts }: { companyId: string; rows: FunctionRow[]; posts: { id: string; name: string }[] }) {
  const [query, setQuery] = useState('');
  const [division, setDivision] = useState('');
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [pending, start] = useTransition();
  const divisions = [...new Map(rows.flatMap((r) => (r.division ? [[r.division.id, r.division] as const] : []))).values()].sort((a, b) => (a.boardNo ?? 0) - (b.boardNo ?? 0));
  const q = query.trim().toLowerCase();
  const shown = rows
    .filter((r) => !division || r.division?.id === division)
    .filter((r) => !q || [r.name, r.post?.name, r.department?.name, ...r.executors.map((e) => `${e.name} ${e.sessionName ?? ''}`)].join(' ').toLowerCase().includes(q));
  const field = { background: 'hsl(var(--card))', color: 'inherit', border: '1px solid hsl(var(--border))', borderRadius: 8, padding: '8px 10px', fontSize: 14 } as const;
  const muted = { color: 'hsl(var(--muted-foreground))' } as const;
  const cell = { padding: '10px 12px', borderTop: '1px solid hsl(var(--border))', verticalAlign: 'top' } as const;

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <input type="search" aria-label="Пошук функції" placeholder="Пошук: функція, посада, сесія" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...field, flex: '1 1 260px' }} />
        <select aria-label="Відділення" value={division} onChange={(e) => setDivision(e.target.value)} style={field}>
          <option value="">Усі відділення</option>
          {divisions.map((d) => <option key={d.id} value={d.id}>{`${d.boardNo}. ${d.name}`}</option>)}
        </select>
        <button style={{ ...field, cursor: 'pointer', background: 'hsl(var(--primary))', borderColor: 'transparent', color: '#fff', fontWeight: 600 }}
          onClick={() => setDialog({ title: 'Нова функція', note: 'Відповідальну посаду виберете в таблиці.', field: { label: 'Функція', placeholder: 'Наприклад, Відповідати на заявки з сайту' }, action: 'Додати функцію', run: (name) => addFunction(companyId, name) })}>
          + функція
        </button>
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', background: 'hsl(var(--card))' }}>
        <table className="cards" style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: 'left', ...muted }}>
              {['Функція', 'Відповідальна посада', 'Відділ і відділення', 'Виконавець і сесія', ''].map((h) => <th key={h} style={{ padding: '10px 12px', fontWeight: 600, fontSize: 12 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td style={{ ...cell, fontWeight: 600 }}>
                  {r.name}
                  {(r.proposed || !r.executors.length) && (
                    <span title={!r.post ? 'Немає відповідальної посади' : !r.executors.length ? 'На посаді нікого немає' : 'Розподіл запропонувала сесія, не підтверджено'} style={{ marginLeft: 8, fontWeight: 400, fontSize: 12, padding: '1px 7px', borderRadius: 999, border: '1px solid hsl(var(--warning))', color: 'hsl(var(--warning))', whiteSpace: 'nowrap' }}>перевірити</span>
                  )}
                  {r.process && <a href={`/company/${companyId}/processes/${r.process.id}`} style={{ display: 'block', fontWeight: 400, fontSize: 12, color: 'inherit' }}>Процес: {r.process.name}</a>}
                </td>
                <td style={cell} data-label="Відповідальна посада">
                  <select aria-label={`Відповідальна посада: ${r.name}`} disabled={pending} value={r.post?.id ?? ''} onChange={(e) => { const unitId = e.target.value || null; start(() => updateFunction(companyId, r.id, { unitId })); }} style={{ ...field, width: 250, padding: '5px 6px' }}>
                    <option value="">Відповідального поки немає</option>
                    {posts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  {r.post && <a href={`/company/${companyId}/instructions?post=${r.post.id}`} style={{ display: 'block', fontSize: 12, color: 'inherit', marginTop: 4 }}>Інструкції посади</a>}
                </td>
                <td style={cell} data-label="Відділ і відділення">
                  {r.department?.name ?? '—'}
                  <div style={{ fontSize: 12, ...muted }}>{r.division ? `${r.division.boardNo}. ${r.division.name}` : ''}</div>
                </td>
                <td style={cell} data-label="Виконавець і сесія">
                  {r.executors.length ? r.executors.map((e) => (
                    <div key={e.name} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginBottom: 4 }}>
                      <PersonIcon agent={e.isAgent} />
                      <span>{e.sessionName ? <>Сесія Claude Code: <b>{e.sessionName}</b></> : e.name}</span>
                    </div>
                  )) : <span style={{ display: 'flex', gap: 6, ...muted }}><PersonIcon vacant /> відповідального поки немає</span>}
                </td>
                <td style={{ ...cell, textAlign: 'right' }}>
                  <button aria-label={`Видалити функцію ${r.name}`} title="Видалити функцію" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, ...muted }}
                    onClick={() => setDialog({ title: `Видалити функцію «${r.name}»?`, action: 'Видалити', run: () => deleteFunction(companyId, r.id) })}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p style={{ padding: 14, margin: 0, fontSize: 14, ...muted }}>{rows.length ? 'Нічого не знайдено.' : 'Функцій ще немає. Додайте першу.'}</p>}
      </div>
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
