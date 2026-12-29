'use client';
import { useState, useTransition } from 'react';
import { setProcessInstructions } from '@/app/company/[id]/actions';

/** Інструкції, привʼязані до процесу (step = null) чи до окремого кроку. */
export default function InstructionPins({ companyId, processId, step, ids, all }: { companyId: string; processId: string; step: number | null; ids: string[]; all: { id: string; title: string }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const attached = ids.flatMap((id) => all.filter((i) => i.id === id));
  const free = all.filter((i) => !ids.includes(i.id));
  const save = (next: string[]) => {
    setError('');
    start(async () => {
      try {
        await setProcessInstructions(companyId, processId, step, next);
      } catch {
        setError('Не вдалося зберегти');
      }
    });
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}>
      {attached.map((i) => (
        <span key={i.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, border: '1px solid hsl(var(--border))', borderRadius: 999, padding: '2px 4px 2px 9px' }}>
          <a href={`/company/${companyId}/instructions?open=${i.id}#i-${i.id}`} title={`Відкрити: ${i.title}`} style={{ color: 'inherit', textDecoration: 'none' }}>📄 {i.title}</a>
          <button type="button" disabled={pending} aria-label={`Відвʼязати ${i.title}`} title="Відвʼязати" onClick={() => save(ids.filter((x) => x !== i.id))} style={{ background: 'none', border: 'none', color: 'hsl(var(--muted-foreground))', cursor: 'pointer', fontSize: 14, padding: '0 4px' }}>×</button>
        </span>
      ))}
      <select aria-label="Привʼязати інструкцію" disabled={pending} value="" onChange={(e) => { if (e.target.value) save([...ids, e.target.value]); }}
        style={{ maxWidth: 190, background: 'transparent', color: 'hsl(var(--muted-foreground))', border: '1px dashed hsl(var(--border))', borderRadius: 999, padding: '3px 6px', fontSize: 12, cursor: 'pointer' }}>
        <option value="">+ інструкція</option>
        {free.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
      </select>
      {error && <span role="alert" style={{ color: 'hsl(var(--danger))' }}>{error}</span>}
    </div>
  );
}
