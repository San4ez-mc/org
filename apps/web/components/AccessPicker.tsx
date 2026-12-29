'use client';
import { useEffect, useState, useTransition } from 'react';
import { setInstructionAccess } from '@/app/company/[id]/actions';

export interface PostGroup { name: string; posts: { id: string; name: string }[] }

/** Галочки «кому доступна інструкція»; кожна зміна зберігається одразу. */
export default function AccessPicker({ companyId, instructionId, groups, checked, locked }: { companyId: string; instructionId: string; groups: PostGroup[]; checked: string[]; locked: string[] }) {
  const [ids, setIds] = useState(checked);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const saved = checked.join();
  useEffect(() => { setIds(saved ? saved.split(',') : []); }, [saved]);

  const flip = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    setIds(next);
    setError('');
    start(async () => {
      try {
        await setInstructionAccess(companyId, instructionId, next);
      } catch {
        setIds(ids);
        setError('Не вдалося зберегти доступ. Спробуйте ще раз.');
      }
    });
  };

  return (
    <fieldset disabled={pending} style={{ border: 'none', borderTop: '1px solid hsl(var(--border))', margin: '14px 0 0', padding: '12px 0 0' }}>
      <legend style={{ fontSize: 14, fontWeight: 600, padding: 0 }}>Доступ посад {pending && <span style={{ fontWeight: 400, color: 'hsl(var(--muted-foreground))' }}>зберігаю…</span>}</legend>
      <p style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', margin: '2px 0 10px' }}>Сірі галочки стоять за ієрархією: інструкція діє на всіх нижче. Решту відкривайте чи закривайте самі.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 14 }}>
        {groups.map((g) => (
          <div key={g.name}>
            <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginBottom: 4 }}>{g.name}</div>
            {g.posts.map((p) => (
              <label key={p.id} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', fontSize: 12, padding: '2px 0', cursor: 'pointer' }}>
                <input type="checkbox" checked={locked.includes(p.id) || ids.includes(p.id)} disabled={locked.includes(p.id)} onChange={() => flip(p.id)} />
                {p.name}
              </label>
            ))}
          </div>
        ))}
      </div>
      {error && <p role="alert" style={{ fontSize: 12, color: 'hsl(var(--danger))', margin: '8px 0 0' }}>{error}</p>}
    </fieldset>
  );
}
