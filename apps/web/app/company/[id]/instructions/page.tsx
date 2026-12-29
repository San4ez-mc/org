import { getCompany, getInstructions, getInstructionRecords } from '@/lib/api';
import CompanyHeader from '@/components/CompanyTabs';
import DriveTree from '@/components/DriveTree';
import AccessPicker from '@/components/AccessPicker';
import StorageIcon from '@/components/StorageIcon';

export const dynamic = 'force-dynamic';

export default async function InstructionsPage({ params, searchParams }: { params: { id: string }; searchParams: { div?: string; dept?: string; post?: string; open?: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  if (!company) return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Компанію не знайдено.</p>;
  const tree = await getInstructions(params.id).catch(() => []);
  const records = await getInstructionRecords(params.id).catch(() => []);
  const postName = new Map(company.orgUnits.map((u) => [u.id, u.name]));
  const names = (ids: string[]) => ids.map((id) => postName.get(id)).filter(Boolean).join(', ') || '—';
  const muted = { fontSize: 12, color: 'hsl(var(--muted-foreground))' } as const;
  const units = company.orgUnits;
  const byId = new Map(units.map((u) => [u.id, u]));
  /** Чи стоїть одиниця всередині іншої (або є нею). */
  const within = (id: string | null | undefined, rootId: string) => {
    for (let u = id ? byId.get(id) : undefined, n = 0; u && n < 8; u = u.parentId ? byId.get(u.parentId) : undefined, n++) if (u.id === rootId) return true;
    return false;
  };
  const up = (id: string | undefined, type: string) => {
    for (let u = id ? byId.get(id) : undefined, n = 0; u && n < 8; u = u.parentId ? byId.get(u.parentId) : undefined, n++) if (u.type === type) return u;
    return undefined;
  };
  // Посилання з картки посади передає лише post — відділ і відділення виводимо з нього.
  const selected = units.find((u) => u.type === 'POST' && u.id === searchParams.post);
  const dept = up(selected?.id ?? searchParams.dept, 'DEPARTMENT');
  const division = up(selected?.id ?? dept?.id ?? searchParams.div, 'DIVISION');
  const divisions = units.filter((u) => u.type === 'DIVISION').sort((x, y) => (x.boardNo === 7 ? 0 : x.boardNo ?? 0) - (y.boardNo === 7 ? 0 : y.boardNo ?? 0));
  const departments = division ? units.filter((u) => u.type === 'DEPARTMENT' && within(u.id, division.id)) : [];
  const posts = division ? units.filter((u) => u.type === 'POST' && within(u.id, (dept ?? division).id)) : [];
  const scope = selected ?? dept ?? division;
  // Ієрархія: компанія → відділення → відділ → посада; кожен рівень діє для всіх нижче.
  const levelOf = (r: (typeof records)[number]) => {
    const t = r.postUnitId ? byId.get(r.postUnitId)?.type : undefined;
    return !r.postUnitId ? 0 : t === 'DIVISION' ? 1 : t === 'DEPARTMENT' || t === 'SECTION' ? 2 : 3;
  };
  const allPosts = units.filter((u) => u.type === 'POST');
  /** Посади, на які інструкція діє вже через своє місце в ієрархії. */
  const inherited = (r: (typeof records)[number]) => allPosts.filter((p) => !r.postUnitId || within(p.id, r.postUnitId)).map((p) => p.id);
  const applies = (r: (typeof records)[number]) =>
    !r.postUnitId // загальна — всім
    || within(scope!.id, r.postUnitId) // успадкована згори
    || [r.postUnitId, ...r.accessPostIds].some((id) => within(id, scope!.id)); // своя, нижча або відкрита галочкою
  const shown = (scope ? records.filter(applies) : records).slice().sort((x, y) => x.title.localeCompare(y.title, 'uk'));
  const reach = (r: (typeof records)[number]) => {
    const extra = r.accessPostIds.filter((id) => !inherited(r).includes(id));
    const where = !r.postUnitId ? 'усі посади' : levelOf(r) === 3 ? names([r.postUnitId]) : `усі посади: ${names([r.postUnitId])}`;
    return extra.length ? `${where}; також ${names(extra)}` : where;
  };
  const base = `/company/${params.id}/instructions`;
  const groups = divisions
    .map((d) => ({ name: `${d.boardNo}. ${d.name}`, posts: units.filter((u) => u.type === 'POST' && within(u.id, d.id)).map((u) => ({ id: u.id, name: u.name })) }))
    .filter((g) => g.posts.length);
  const chip = (active: boolean) => ({ fontSize: 12, padding: '5px 10px', borderRadius: 999, textDecoration: 'none', color: 'inherit', border: `1px solid ${active ? 'hsl(var(--primary))' : 'hsl(var(--border))'}`, background: active ? 'hsl(var(--muted))' : 'transparent' }) as const;

  /** До яких процесів і кроків привʼязана інструкція. */
  const pinnedTo = (id: string) => (company.processes ?? []).flatMap((p) => [
    ...(p.instructionIds?.includes(id) ? [{ key: p.id, href: p.id, text: p.name }] : []),
    ...(p.steps ?? []).flatMap((s, i) => (s.instructionIds?.includes(id) ? [{ key: `${p.id}-${i}`, href: p.id, text: `${p.name}, крок ${i + 1}: ${s.action}` }] : [])),
  ]);
  const card = (r: (typeof records)[number]) => (
    <details key={r.id} id={`i-${r.id}`} open={searchParams.open === r.id} style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', padding: '10px 14px', marginBottom: 8 }}>
          <summary style={{ cursor: 'pointer' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {(r.body || !r.driveDocId) && <StorageIcon place="platform" />}
              {r.driveDocId && <StorageIcon place="drive" />}
              <span style={{ fontSize: 14, fontWeight: 600 }}>{r.title}</span>
              <span role="img" aria-label={r.status === 'ACTIVE' ? 'Діюча' : 'Чернетка'} title={r.status === 'ACTIVE' ? 'Діюча' : 'Чернетка'} style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: r.status === 'ACTIVE' ? 'hsl(var(--success))' : 'hsl(var(--warning))' }} />
            </span>
            <div style={muted}>Діє для: {reach(r)}</div>
          </summary>
          {r.composition && (
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5, margin: '10px 0 0', padding: 12, borderRadius: 8, background: 'hsl(var(--background))' }}>{`Зараз за оргструктурою\n${r.composition}`}</pre>
          )}
          {r.body ? (
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5, margin: '10px 0 0' }}>{r.body}</pre>
          ) : r.driveDocId ? (
            <a href={`https://docs.google.com/document/d/${r.driveDocId}`} target="_blank" rel="noreferrer" style={{ fontSize: 14 }}>Відкрити на Drive</a>
          ) : null}
          {pinnedTo(r.id).length > 0 && (
            <div style={{ marginTop: 10, fontSize: 12 }}>
              <span style={muted}>Привʼязана до процесів:</span>
              {pinnedTo(r.id).map((x) => <a key={x.key} href={`/company/${params.id}/processes/${x.href}`} style={{ display: 'block', color: 'inherit' }}>⚙️ {x.text}</a>)}
            </div>
          )}
          {r.source && <p style={{ ...muted, margin: '10px 0 0' }}>Джерело: {r.source}</p>}
          <AccessPicker companyId={params.id} instructionId={r.id} groups={groups} checked={r.accessPostIds} locked={inherited(r)} />
        </details>
  );
  // Дерево: відділення → його інструкції → відділи → під кожним посади.
  type Unit = (typeof units)[number];
  const childrenOf = (id: string) => units.filter((u) => u.parentId === id && (u.type === 'DEPARTMENT' || u.type === 'SECTION' || u.type === 'POST'));
  const visible = (u: Unit): boolean => !scope || within(u.id, scope.id) || within(scope.id, u.id) || shown.some((r) => within(r.postUnitId, u.id));
  const KIND: Record<string, string> = { DIVISION: 'Відділення', DEPARTMENT: 'Відділ', SECTION: 'Секція', POST: 'Посада' };
  const node = (u: Unit): React.ReactNode => {
    const own = shown.filter((r) => r.postUnitId === u.id);
    const below = childrenOf(u.id).filter(visible);
    const heading = (
      <>
        {!u.name.includes(KIND[u.type].toLowerCase()) && !u.name.startsWith(KIND[u.type]) && <span style={{ ...muted, fontWeight: 400, marginRight: 6 }}>{KIND[u.type]}</span>}
        {u.type === 'DIVISION' ? `${u.boardNo}. ${u.name}` : u.name}
        {!own.length && <span style={{ ...muted, fontWeight: 400, marginLeft: 8 }}>своїх інструкцій поки немає</span>}
      </>
    );
    const body = (
      <div style={{ marginLeft: 7, paddingLeft: 14, borderLeft: '1px solid hsl(var(--border))' }}>
        {own.map(card)}
        {below.map(node)}
      </div>
    );
    if (!own.length && !below.length) return <div key={u.id} style={{ fontSize: 14, fontWeight: 600, padding: '4px 0 4px 15px' }}>{heading}</div>;
    return (
      <details key={u.id} open style={{ margin: '6px 0' }}>
        <summary style={{ cursor: 'pointer', fontSize: u.type === 'DIVISION' ? 15 : 13.5, fontWeight: 600, padding: '4px 0' }}>{heading}</summary>
        {body}
      </details>
    );
  };

  return (
    <div>
      <CompanyHeader company={company} />
      <h1 style={{ fontSize: 16, fontWeight: 600, margin: '4px 0 6px' }}>Інструкції</h1>
      <a href={`/company/${params.id}/journal?entity=instruction`} style={{ display: 'inline-block', marginBottom: 8 }}>Журнал змін інструкцій</a>
      {[
        { label: 'Відділення', items: divisions, active: division?.id, all: base, href: (id: string) => `${base}?div=${id}`, show: true },
        { label: 'Відділ', items: departments, active: dept?.id, all: `${base}?div=${division?.id}`, href: (id: string) => `${base}?dept=${id}`, show: !!division },
        { label: 'Посада', items: posts, active: selected?.id, all: dept ? `${base}?dept=${dept.id}` : `${base}?div=${division?.id}`, href: (id: string) => `${base}?post=${id}`, show: !!division },
      ].filter((row) => row.show).map((row) => (
        <nav key={row.label} aria-label={`Фільтр: ${row.label}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <span style={{ ...muted, width: 84 }}>{row.label}</span>
          <a href={row.all} style={chip(!row.active)}>Усі</a>
          {row.items.map((u) => <a key={u.id} href={row.href(u.id)} style={chip(row.active === u.id)}>{u.boardNo && u.type === 'DIVISION' ? `${u.boardNo}. ${u.name}` : u.name}</a>)}
          {!row.items.length && <span style={muted}>немає</span>}
        </nav>
      ))}

      {records.filter((r) => levelOf(r) === 0).map(card)}
      {!records.some((r) => levelOf(r) === 0) && <p style={muted}>Загальної інструкції компанії поки немає.</p>}
      {divisions.filter(visible).map(node)}

      {!scope && (
        <>
      <h3 style={{ fontSize: 14, fontWeight: 600, margin: '18px 0 6px' }}>Google Drive</h3>
      <p style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginBottom: 14 }}>
        Оригінали з Google Drive (Відділення побудови → Посадові інструкції). Клікни на інструкцію — відкриється на Drive.
      </p>

      <div style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', padding: 14 }}>
        {tree.length ? <DriveTree nodes={tree} /> : <p style={{ fontSize: 14, color: 'hsl(var(--muted-foreground))' }}>Папку інструкцій ще не знайдено на Drive.</p>}
      </div>
        </>
      )}
    </div>
  );
}
