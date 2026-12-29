'use client';
import { useEffect, useState, useTransition } from 'react';
import type { OrgUnit } from '@/lib/api';
import { getPostInstructions, savePostInstruction, updateOrgUnit, type PostInstruction } from '@/app/company/[id]/actions';

const field = { width: '100%', boxSizing: 'border-box', background: 'hsl(var(--background))', color: 'inherit', border: '1px solid hsl(var(--border))', borderRadius: 8, padding: '8px 10px', fontSize: 13 } as const;
const label = { fontSize: 11.5, color: 'hsl(var(--muted-foreground))', margin: '10px 0 4px' } as const;

type Draft = { id: string | null; title: string; body: string; status: 'DRAFT' | 'ACTIVE'; access: string[]; source: string | null; onDrive: boolean };

/** Картка посади: хто обіймає, ЦКП і тексти інструкцій. */
export default function PostPanel({ companyId, post, posts, people, onClose }: { companyId: string; post: OrgUnit; posts: OrgUnit[]; people: string[]; onClose: () => void }) {
  const [ckp, setCkp] = useState(post.ckp ?? '');
  const [items, setItems] = useState<Draft[] | null>(null);
  const [msg, setMsg] = useState('');
  const [pending, start] = useTransition();

  const toDraft = (i: PostInstruction): Draft => ({ id: i.id, title: i.title, body: i.body ?? '', status: i.status, access: i.accessPostIds?.length ? i.accessPostIds : [post.id], source: i.source, onDrive: !i.body && !!i.driveDocId });
  const empty = (): Draft => ({ id: null, title: `Інструкція: ${post.name}`, body: '', status: 'DRAFT', access: [post.id], source: null, onDrive: false });

  useEffect(() => {
    let alive = true;
    getPostInstructions(companyId, post.id)
      .then((list) => { if (alive) setItems(list.length ? list.map(toDraft) : [empty()]); })
      .catch((e) => { if (alive) { setItems([]); setMsg((e as Error).message); } });
    return () => { alive = false; };
  }, [companyId, post.id]);

  const patch = (idx: number, p: Partial<Draft>) => setItems((list) => list!.map((d, i) => (i === idx ? { ...d, ...p } : d)));

  const save = (idx: number) => {
    const d = items![idx];
    setMsg('');
    start(async () => {
      try {
        await savePostInstruction(companyId, post.id, d.id, { title: d.title, body: d.body, status: d.status, accessPostIds: d.access });
        const list = await getPostInstructions(companyId, post.id);
        setItems(list.map(toDraft));
        setMsg('Збережено');
      } catch (e) {
        setMsg((e as Error).message);
      }
    });
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 50, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 100%)', height: '100%', overflowY: 'auto', background: 'hsl(var(--card))', borderLeft: '1px solid hsl(var(--border))', padding: 18, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{post.name}</div>
            <div style={{ fontSize: 12.5, color: 'hsl(var(--muted-foreground))' }}>{people.length ? people.join(', ') : 'вакансія'}</div>
          </div>
          <button onClick={onClose} title="Закрити" style={{ background: 'none', border: 'none', color: 'inherit', fontSize: 20, cursor: 'pointer' }}>×</button>
        </div>

        <div style={label}>ЦКП посади</div>
        <textarea rows={2} value={ckp} onChange={(e) => setCkp(e.target.value)}
          onBlur={() => { if (ckp !== (post.ckp ?? '')) start(() => updateOrgUnit(companyId, post.id, { ckp })); }} style={field} />

        {items === null ? (
          <p style={label}>Завантаження…</p>
        ) : (
          items.map((d, idx) => (
            <div key={d.id ?? 'new'} style={{ marginTop: 18 }}>
              <input value={d.title} onChange={(e) => patch(idx, { title: e.target.value })} style={{ ...field, fontWeight: 600 }} />
              <div style={label}>
                Де зберігається: <b>{d.onDrive ? 'Google Drive' : 'в системі'}</b>
                {d.source && <> · Джерело: {d.source}</>}
              </div>
              <details style={{ fontSize: 12.5 }}>
                <summary style={{ cursor: 'pointer' }}>
                  Доступна посадам: {posts.filter((p) => d.access.includes(p.id)).map((p) => p.name).join(', ') || '—'}
                </summary>
                {posts.map((p) => (
                  <label key={p.id} style={{ display: 'flex', gap: 6, margin: '4px 0 0 8px' }}>
                    <input type="checkbox" checked={d.access.includes(p.id)}
                      onChange={(e) => patch(idx, { access: e.target.checked ? [...d.access, p.id] : d.access.filter((x) => x !== p.id) })} />
                    {p.name}
                  </label>
                ))}
              </details>
              <textarea rows={18} value={d.body} onChange={(e) => patch(idx, { body: e.target.value })} placeholder="Текст інструкції"
                style={{ ...field, marginTop: 8, fontFamily: 'inherit', lineHeight: 1.5 }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                <select value={d.status} onChange={(e) => patch(idx, { status: e.target.value as Draft['status'] })} style={{ ...field, width: 'auto' }}>
                  <option value="DRAFT">Чернетка</option>
                  <option value="ACTIVE">Діюча</option>
                </select>
                <button disabled={pending} onClick={() => save(idx)} style={{ background: 'hsl(var(--primary))', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, cursor: 'pointer' }}>
                  {pending ? 'Зберігаю…' : 'Зберегти'}
                </button>
              </div>
            </div>
          ))
        )}
        {msg && <div style={label}>{msg}</div>}
      </div>
    </div>
  );
}
