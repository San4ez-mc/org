'use client';
import { useTransition } from 'react';
import { setProcessOwner } from '@/app/company/[id]/actions';

/** Власник процесу: посада, яка відповідає за весь результат. */
export default function ProcessOwner({ companyId, processId, ownerId, posts }: { companyId: string; processId: string; ownerId: string | null; posts: { id: string; label: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <label style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 14 }}>
      <b>Власник процесу:</b>
      <select
        value={ownerId ?? ''}
        disabled={pending}
        onChange={(e) => { const id = e.target.value || null; start(() => setProcessOwner(companyId, processId, id)); }}
        style={{ maxWidth: '100%', background: 'hsl(var(--card))', color: 'inherit', border: '1px solid hsl(var(--border))', borderRadius: 8, padding: '6px 8px', fontSize: 13 }}
      >
        <option value="">Відповідального поки немає</option>
        {posts.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
  );
}
