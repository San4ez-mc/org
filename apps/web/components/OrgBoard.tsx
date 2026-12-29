'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { toPng, toSvg } from 'html-to-image';
import type { OrgUnit, Member, Statistic } from '@/lib/api';
import { updateOrgUnit, addDepartment, addPost, deleteUnit, moveUnit } from '@/app/company/[id]/actions';
import PostPanel from '@/components/PostPanel';
import PersonIcon from '@/components/PersonIcon';
import Dialog, { type DialogSpec } from '@/components/Dialog';
import Icon from '@/components/Icon';

// #214 Міні-графік тренду статистики на картці одиниці.
function Sparkline({ stat }: { stat: Statistic }) {
  const pts = (stat.points || []).filter((p) => typeof p.value === 'number');
  if (pts.length < 2) return null;
  const w = 84, h = 22, pad = 2;
  const vals = pts.map((p) => p.value);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const coords = pts.map((p, i) => {
    const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p.value - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const up = vals[vals.length - 1] >= vals[0];
  const good = up === stat.higherIsBetter;
  const color = good ? 'hsl(var(--success))' : 'hsl(var(--danger))';
  const last = pts[pts.length - 1].value;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }} title={`${stat.name}: ${last}${stat.unit ? ' ' + stat.unit : ''}`}>
      <svg width={w} height={h} style={{ flex: '0 0 auto' }}>
        <polyline points={coords.join(' ')} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={coords[coords.length - 1].split(',')[0]} cy={coords[coords.length - 1].split(',')[1]} r={2} fill={color} />
      </svg>
      <span style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {stat.name}: <b style={{ color }}>{last}{stat.unit ? ` ${stat.unit}` : ''}</b>
      </span>
    </div>
  );
}

const DIVISION_PAEI: Record<number, 'P' | 'A' | 'E' | 'I'> = { 7: 'E', 1: 'I', 2: 'E', 3: 'A', 4: 'P', 5: 'A', 6: 'I' };
const BOARD_ORDER = [7, 1, 2, 3, 4, 5, 6];
const PAEI_COLOR: Record<string, string> = { P: '#e07a7a', A: '#7a93d6', E: '#6bbf72', I: '#d6b84f' };

// Верхівка борду однакова для всіх компаній: рада засновників тримає
// адміністративне відділення, виконавчий директор — решту через трьох заступників.
const COUNCIL = { name: 'Рада засновників', divisions: [7] };
const CEO = { name: 'Виконавчий директор' };
const DEPUTIES = [
  { key: 'adm', name: 'Заступник з адміністративних питань', divisions: [1, 2] },
  { key: 'tech', name: 'Заступник з технічних питань', divisions: [3, 4, 5] },
  { key: 'public', name: 'Заступник по роботі з публікою', divisions: [6] },
];

// Геометрія колонок. Лінії малюємо в SVG за обчисленими центрами: підганяти
// з'єднання псевдоелементами на вкладених флексах — це щоразу нова халепа
// при зміні висоти картки, а тут координати не залежать від вмісту.
const COL_W = 300;
const COL_MIN = 52; // згорнута колонка
const COL_GAP = 14;
const CHIEF_W = 230;

/** Ширини й центри колонок з урахуванням згорнутих. */
function layout(collapsed: number[]) {
  const widths = BOARD_ORDER.map((n) => (collapsed.includes(n) ? COL_MIN : COL_W));
  const centers: number[] = [];
  let left = 0;
  for (const w of widths) { centers.push(left + w / 2); left += w + COL_GAP; }
  // Верхівка (чотири керівники в ряд) не може стати вужчою за свої картки.
  const width = Math.max(left - COL_GAP, 4 * (CHIEF_W + 8));
  const colX = (no: number) => centers[BOARD_ORDER.indexOf(no)];
  /** Центр групи колонок — над ними стоїть керівник. */
  const groupX = (nos: number[]) => (Math.min(...nos.map(colX)) + Math.max(...nos.map(colX))) / 2;
  return { width, colX, groupX };
}

/** Розсуває картки керівників, щоб вони не наїжджали одна на одну й не виходили за борд. */
function spread(xs: number[], width: number) {
  const out: number[] = [];
  xs.forEach((x, i) => out.push(Math.max(x, i ? out[i - 1] + CHIEF_W + 8 : CHIEF_W / 2)));
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i], i === out.length - 1 ? width - CHIEF_W / 2 : out[i + 1] - CHIEF_W - 8);
  return out;
}

const LINE = 'hsl(var(--border))';

/** Вертикальний відрізок від keeper вниз і горизонтальна планка до дітей. */
function Connectors({ from, to, height, width }: { from: number; to: number[]; height: number; width: number }) {
  if (!to.length) return null;
  const mid = height / 2;
  const left = Math.min(from, ...to);
  const right = Math.max(from, ...to);
  return (
    <svg width={width} height={height} style={{ display: 'block' }}>
      <line x1={from} y1={0} x2={from} y2={mid} stroke={LINE} strokeWidth={1.5} />
      {to.length > 1 || to[0] !== from ? (
        <line x1={left} y1={mid} x2={right} y2={mid} stroke={LINE} strokeWidth={1.5} />
      ) : null}
      {to.map((x) => <line key={x} x1={x} y1={mid} x2={x} y2={height} stroke={LINE} strokeWidth={1.5} />)}
    </svg>
  );
}

/** Коробка керівника, поставлена по центру своєї групи колонок. */
function Chief({ x, name, holder, people }: { x: number; name: string; holder?: { name: string; isAgent?: boolean }; people: boolean }) {
  const w = CHIEF_W;
  return (
    <div
      style={{
        position: 'absolute', left: x - w / 2, width: w, top: 0, bottom: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center',
        background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))',
        borderRadius: 8, padding: '7px 10px', textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.25 }}>{name}</div>
      {people && (
        <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginTop: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <PersonIcon agent={holder?.isAgent} vacant={!holder} /> {holder?.name ?? 'відповідального поки немає'}
        </div>
      )}
    </div>
  );
}

export default function OrgBoard({ units, members, companyId, statistics = [], companyCkp }: { units: OrgUnit[]; members: Member[]; companyId: string; statistics?: Statistic[]; companyCkp?: string | null }) {
  // статистики за одиницею (перша на одиницю — для sparkline на картці)
  const statOf = (unitId: string) => statistics.find((s) => s.orgUnitId === unitId);
  const [scale, setScale] = useState(1);
  const [showPeople, setShowPeople] = useState(true);
  const boardRef = useRef<HTMLDivElement>(null);
  // Масштаб і положення схеми — зручність конкретного браузера, окремо на кожну компанію.
  const viewRef = useRef<HTMLDivElement>(null);
  const viewKey = `org_board_${companyId}`;
  const [restored, setRestored] = useState(false);
  const pos = useRef({ x: 0, y: 0 });
  const [collapsed, setCollapsed] = useState<number[]>([]);
  const toggle = (n: number) => setCollapsed((c) => (c.includes(n) ? c.filter((x) => x !== n) : [...c, n]));
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const saveView = (s: number) => {
    try { localStorage.setItem(viewKey, JSON.stringify({ scale: s, collapsed, ...pos.current })); } catch { /* приватне вікно */ }
  };
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(viewKey) ?? '{}');
      if (v.scale >= 0.4 && v.scale <= 1.6) setScale(v.scale);
      pos.current = { x: Number(v.x) || 0, y: Number(v.y) || 0 };
      if (Array.isArray(v.collapsed)) setCollapsed(v.collapsed.filter((n: unknown) => BOARD_ORDER.includes(n as number)));
    } catch { /* зіпсоване значення — лишаємо типове */ }
    setRestored(true);
  }, [viewKey]);
  useEffect(() => {
    // Прокрутку відновлюємо після того, як масштаб уже застосовано (є що прокручувати).
    if (restored) viewRef.current?.scrollTo(pos.current.x, pos.current.y);
  }, [restored]);
  useEffect(() => {
    if (restored) saveView(scale);
  }, [scale, collapsed, restored]); // eslint-disable-line react-hooks/exhaustive-deps
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const pan = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  const panned = useRef(false);
  const panProps = {
    onPointerDown: (e: React.PointerEvent) => {
      panned.current = false;
      if (e.pointerType === 'touch' || e.button !== 0 || (e.target as HTMLElement).closest('button, a, input, select, textarea, label, [draggable="true"]')) return;
      pan.current = { x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const p = pan.current;
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!p.moved) { p.moved = true; panned.current = true; setPanning(true); e.currentTarget.setPointerCapture(e.pointerId); }
      e.preventDefault();
      const view = e.currentTarget;
      view.scrollLeft -= dx;
      if (view.scrollHeight > view.clientHeight) view.scrollTop -= dy; else window.scrollBy(0, -dy);
      p.x = e.clientX;
      p.y = e.clientY;
    },
    onPointerUp: () => { pan.current = null; setPanning(false); },
    onPointerCancel: () => { pan.current = null; setPanning(false); },
    // Після перетягування клік не повинен відкривати редагування.
    onClickCapture: (e: React.MouseEvent) => { if (panned.current) { e.stopPropagation(); e.preventDefault(); panned.current = false; } },
  };
  const [editId, setEditId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // #218 Drag&drop: перенесення посади в інший підрозділ.
  const [draggedPost, setDraggedPost] = useState<{ id: string; parentId: string | null } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [, startMove] = useTransition();

  function dropProps(targetId: string) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (draggedPost && draggedPost.parentId !== targetId) { e.preventDefault(); setDropTarget(targetId); }
      },
      onDragLeave: () => setDropTarget((t) => (t === targetId ? null : t)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const dp = draggedPost;
        setDropTarget(null);
        setDraggedPost(null);
        if (dp && dp.parentId !== targetId) startMove(() => moveUnit(companyId, dp.id, targetId));
      },
    };
  }

  // #201 Експорт борду у PNG/SVG (клієнтський — з реального DOM зі стилями).
  async function exportBoard(kind: 'png' | 'svg') {
    const node = boardRef.current;
    if (!node) return;
    setExporting(true);
    try {
      const bg = getComputedStyle(document.body).backgroundColor || '#0d1117';
      const opts = { backgroundColor: bg, cacheBust: true, pixelRatio: 2 };
      const dataUrl = kind === 'png' ? await toPng(node, opts) : await toSvg(node, opts);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `org-structure.${kind}`;
      a.click();
    } catch (e) {
      setDialog({ title: 'Не вдалося експортувати', note: (e as Error).message, action: 'Зрозуміло', run: async () => {} });
    } finally {
      setExporting(false);
    }
  }

  const divisions = units.filter((u) => u.type === 'DIVISION');
  const byBoard = (n: number) => divisions.find((d) => d.boardNo === n);
  const childrenOf = (id: string, t: OrgUnit['type']) => units.filter((u) => u.parentId === id && u.type === t);

  // Люди на посаді
  const peopleOf = (postId: string): { name: string; isAgent?: boolean }[] =>
    members.filter((m) => m.posts.some((p) => p.postUnitId === postId)).map((m) => ({ name: m.sessionName ? `сесія «${m.sessionName}»` : `${m.firstName} ${m.lastName ?? ''}`.trim(), isAgent: m.isAgent }));

  const admin = byBoard(7);
  // Керівні посади стоять або прямо у відділенні, або в його відділах.
  const leadership = admin ? [...childrenOf(admin.id, 'POST'), ...childrenOf(admin.id, 'DEPARTMENT').flatMap((d) => childrenOf(d.id, 'POST'))] : [];

  /** Хто на керівній посаді з такою назвою (якщо посади чи людини нема — вакансія). */
  const holderOf = (name: string) => peopleOf(leadership.find((p) => p.name.toLowerCase() === name.toLowerCase())?.id ?? '')[0];

  const btn = { width: 30, height: 30, borderRadius: 8, border: '1px solid hsl(var(--border))', background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', cursor: 'pointer', fontSize: 16 } as const;

  const { width: boardW, colX, groupX } = layout(collapsed);
  const chiefs = spread(DEPUTIES.map((d) => groupX(d.divisions)), boardW);
  const directorAt = spread([groupX(COUNCIL.divisions), groupX(DEPUTIES.flatMap((d) => d.divisions))], boardW);

  const askDelete = (p: OrgUnit) => setDialog({
    title: `Видалити посаду «${p.name}»?`, note: 'Посада зникне зі схеми.', action: 'Видалити', danger: true,
    run: () => deleteUnit(companyId, p.id),
  });

  const PostChip = ({ p }: { p: OrgUnit }) => {
    const people = peopleOf(p.id);
    return (
      <div
        draggable
        onDragStart={() => setDraggedPost({ id: p.id, parentId: p.parentId ?? null })}
        onDragEnd={() => { setDraggedPost(null); setDropTarget(null); }}
        title="Клік — інструкція, перетягни — в інший підрозділ"
        style={{ fontSize: 12, background: 'hsl(var(--muted))', borderRadius: 6, padding: '3px 7px', marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 6, cursor: 'grab', opacity: draggedPost?.id === p.id ? 0.4 : 1 }}
      >
        <span onClick={() => setOpenPostId(p.id)} style={{ cursor: 'pointer' }} title="Відкрити посаду та інструкцію">
          <span style={{ display: 'block', fontWeight: 600 }}>{p.name}</span>
          {units.find((u) => u.id === p.reportsToUnitId) && (
            <span style={{ display: 'block', color: 'hsl(var(--muted-foreground))', fontSize: 12 }}>↳ керівник: {units.find((u) => u.id === p.reportsToUnitId)!.name}</span>
          )}
          {showPeople && (people.length ? people.map((h) => (
            <span key={h.name} style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3, color: 'hsl(var(--muted-foreground))' }}>
              <PersonIcon agent={h.isAgent} /> {h.name}
            </span>
          )) : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3, color: 'hsl(var(--muted-foreground))' }}>
              <PersonIcon vacant /> відповідального поки немає
            </span>
          ))}
          {statistics.some((s) => s.orgUnitId === p.id) && (
            <span style={{ display: 'block', marginTop: 4, color: 'hsl(var(--muted-foreground))' }}>
              {statistics.filter((s) => s.orgUnitId === p.id).map((s) => `${s.name}: ${s.points?.length ? s.points[s.points.length - 1].value : '—'}`).join(' · ')}
            </span>
          )}
        </span>
        <a
          href={`/company/${companyId}/instructions?post=${p.id}`}
          title={`Інструкції посади «${p.name}»`}
          aria-label={`Інструкції посади ${p.name}`}
          className="card-icon"
        >
          <Icon name="doc" size={16} />
        </a>
        <button title="Редагувати посаду" aria-label={`Редагувати посаду ${p.name}`} onClick={() => setEditId(p.id)} className="card-icon">
          <Icon name="edit" size={16} />
        </button>
        <button
          title="Видалити посаду"
          onClick={() => askDelete(p)}
          style={{ background: 'none', border: 'none', color: 'hsl(var(--muted-foreground))', cursor: 'pointer', padding: 0, fontSize: 14, lineHeight: 1 }}
        >
          ×
        </button>
      </div>
    );
  };

  const addButton = { background: 'none', border: '1px dashed hsl(var(--border))', color: 'hsl(var(--muted-foreground))', borderRadius: 6, padding: '4px 7px', fontSize: 12, cursor: 'pointer', width: '100%' } as const;
  const nameOf = (id: string) => units.find((u) => u.id === id)?.name ?? '';

  const AddDept = ({ divisionId }: { divisionId: string }) => (
    <button
      onClick={() => setDialog({ title: 'Новий відділ', note: `Відділення «${nameOf(divisionId)}»`, field: { label: 'Назва відділу', placeholder: 'Наприклад, Відділ підтримки' }, action: 'Створити відділ', run: (name) => addDepartment(companyId, divisionId, name) })}
      style={{ ...addButton, marginTop: 4 }}
    >
      + відділ
    </button>
  );

  const AddPost = ({ parentId }: { parentId: string }) => (
    <button
      onClick={() => setDialog({ title: 'Нова посада', note: `Де стоїть: «${nameOf(parentId)}»`, field: { label: 'Назва посади', placeholder: 'Наприклад, Менеджер з продажу' }, action: 'Створити посаду', run: (name) => addPost(companyId, parentId, name) })}
      style={{ ...addButton, marginTop: 2 }}
    >
      + посада
    </button>
  );

  return (
    <div>
      {/* Панель інструментів */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button style={btn} onClick={() => setScale((s) => Math.max(0.4, +(s - 0.1).toFixed(2)))} title="Зменшити">−</button>
        <span style={{ fontSize: 14, color: 'hsl(var(--muted-foreground))', width: 44, textAlign: 'center' }}>{Math.round(scale * 100)}%</span>
        <button style={btn} onClick={() => setScale((s) => Math.min(1.6, +(s + 0.1).toFixed(2)))} title="Збільшити">+</button>
        <button style={{ ...btn, width: 'auto', padding: '0 10px', fontSize: 12 }} onClick={() => setScale(1)}>Скинути</button>
        {collapsed.length > 0 && <button style={{ ...btn, width: 'auto', padding: '0 10px', fontSize: 12 }} onClick={() => setCollapsed([])}>Розгорнути всі</button>}
        <button style={{ ...btn, width: 'auto', padding: '0 10px', fontSize: 12 }} disabled={exporting} onClick={() => exportBoard('png')} title="Експорт у PNG">{exporting ? '…' : 'PNG'}</button>
        <button style={{ ...btn, width: 'auto', padding: '0 10px', fontSize: 12 }} disabled={exporting} onClick={() => exportBoard('svg')} title="Експорт у SVG">SVG</button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'hsl(var(--muted-foreground))', cursor: 'pointer' }}>
          <input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} /> показувати людей
        </label>

        <div style={{ display: 'flex', gap: 10, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {([['P', 'Виробник'], ['A', 'Адміністратор'], ['E', 'Підприємець'], ['I', 'Інтегратор']] as const).map(([r, n]) => (
            <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: PAEI_COLOR[r] }} /> {r} · {n}
            </span>
          ))}
        </div>
      </div>

      <div
        ref={viewRef}
        {...panProps}
        onScroll={(e) => { if (!restored) return; pos.current = { x: e.currentTarget.scrollLeft, y: e.currentTarget.scrollTop }; saveView(scale); }}
        style={{ overflow: 'auto', border: '1px solid hsl(var(--border))', borderRadius: 'var(--radius)', background: 'hsl(var(--background))', padding: 16, cursor: panning ? 'grabbing' : 'grab', userSelect: panning ? 'none' : undefined }}
      >
        <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: 'max-content', transition: 'transform 0.12s' }}>
          <div ref={boardRef} style={{ width: 'max-content', background: 'hsl(var(--background))', padding: 4 }}>
          {/* ── Верхівка: рада засновників і виконавчий директор ── */}
          <div style={{ position: 'relative', width: boardW, height: 80 }}>
            {/* Рада засновників стоїть над 7-м відділенням і звʼязана з директором. */}
            <div style={{ position: 'absolute', left: directorAt[0], width: directorAt[1] - directorAt[0], top: 40, height: 1.5, background: LINE }} />
            <Chief x={directorAt[0]} name={COUNCIL.name} people={showPeople} holder={holderOf(COUNCIL.name)} />
            {/* Якщо в компанії є своя назва першої особи (напр. «Генеральний директор») — показуємо її. */}
            <Chief
              x={directorAt[1]}
              name={leadership.find((p) => /директор/i.test(p.name))?.name ?? CEO.name}
              people={showPeople}
              holder={peopleOf(leadership.find((p) => /директор/i.test(p.name))?.id ?? '')[0]}
            />
          </div>

          {/* Директор → заступники. Рада засновників іде вниз своєю лінією. */}
          <div style={{ position: 'relative', height: 22, width: boardW }}>
            <div style={{ position: 'absolute', left: directorAt[0] - 0.75, top: 0, bottom: 0, width: 1.5, background: LINE }} />
            <Connectors from={directorAt[1]} to={chiefs} height={22} width={boardW} />
          </div>

          <div style={{ position: 'relative', width: boardW, height: 80 }}>
            <div style={{ position: 'absolute', left: directorAt[0] - 0.75, top: 0, bottom: 0, width: 1.5, background: LINE }} />
            {DEPUTIES.map((d, i) => <Chief key={d.key} x={chiefs[i]} name={d.name} people={showPeople} holder={holderOf(d.name)} />)}
          </div>

          {/* Заступники і рада → свої відділення */}
          <svg width={boardW} height={22} style={{ display: 'block' }}>
            {[{ from: directorAt[0], to: COUNCIL.divisions },
              ...DEPUTIES.map((d, i) => ({ from: chiefs[i], to: d.divisions }))]
              .map(({ from, to }) => {
                const xs = to.map(colX);
                return (
                  <g key={from}>
                    <line x1={from} y1={0} x2={from} y2={11} stroke={LINE} strokeWidth={1.5} />
                    <line x1={Math.min(from, ...xs)} y1={11} x2={Math.max(from, ...xs)} y2={11} stroke={LINE} strokeWidth={1.5} />
                    {xs.map((x) => <line key={x} x1={x} y1={11} x2={x} y2={22} stroke={LINE} strokeWidth={1.5} />)}
                  </g>
                );
              })}
          </svg>

          <div style={{ display: 'flex', gap: COL_GAP, alignItems: 'stretch', width: boardW }}>
            {BOARD_ORDER.map((n) => {
              const d = byBoard(n);
              if (!d) return null;
              const role = DIVISION_PAEI[n];
              const depts = childrenOf(d.id, 'DEPARTMENT');
              const posts = childrenOf(d.id, 'POST');
              if (collapsed.includes(n)) {
                return (
                  <button key={d.id} onClick={() => toggle(n)} title={`Розгорнути: ${d.name}`} aria-label={`Розгорнути відділення ${d.name}`} aria-expanded={false}
                    style={{ width: COL_MIN, flex: `0 0 ${COL_MIN}px`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '12px 0', cursor: 'pointer', color: 'inherit', background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderTop: `3px solid ${PAEI_COLOR[role]}`, borderRadius: 10 }}>
                    <span aria-hidden>▸</span>
                    <span style={{ writingMode: 'vertical-rl', fontSize: 14, fontWeight: 700 }}>{`${n}. ${d.name}`}</span>
                  </button>
                );
              }
              return (
                <div key={d.id} style={{ width: COL_W, flex: `0 0 ${COL_W}px`, background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 10, borderTop: `3px solid ${PAEI_COLOR[role]}`, padding: 12, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Editable companyId={companyId} unitId={d.id} field="name" value={`${n}. ${d.name}`} bold />
                    <span className={`paei-${role}`} style={{ fontSize: 12, padding: '1px 6px', borderRadius: 5 }}>{role}</span>
                    <a href={`/company/${companyId}/instructions?div=${d.id}`} title={`Інструкції відділення «${d.name}»`} aria-label={`Інструкції відділення ${d.name}`} className="card-icon" style={{ marginLeft: 'auto' }}><Icon name="doc" size={16} /></a>
                    <button title="Редагувати відділення" aria-label={`Редагувати відділення ${d.name}`} onClick={() => setEditId(d.id)} className="card-icon"><Icon name="edit" size={16} /></button>
                    <button title="Згорнути колонку" aria-label={`Згорнути відділення ${d.name}`} aria-expanded onClick={() => toggle(n)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', fontSize: 14, color: 'hsl(var(--muted-foreground))' }}>◂</button>
                  </div>
                  <HeadName unit={d} members={members} />
                  {statOf(d.id) && <Sparkline stat={statOf(d.id)!} />}

                  {/* Відділи висять на спині відділення — видно, що вони його частина,
                      а не просто лежать поруч у тій самій картці. */}
                  <div style={{ position: 'relative', marginTop: depts.length ? 10 : 0 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {depts.map((dep, di) => {
                        const dPosts = childrenOf(dep.id, 'POST');
                        const sections = childrenOf(dep.id, 'SECTION');
                        return (
                          <div key={dep.id} style={{ display: 'flex', alignItems: 'flex-start', position: 'relative' }}>
                            <div style={{ position: 'absolute', left: 7, top: di ? -8 : -10, width: 1.5, background: LINE, ...(di === depts.length - 1 ? { height: (di ? 8 : 10) + 14 } : { bottom: 0 }) }} />
                            <div style={{ width: 16, height: 1.5, background: LINE, marginTop: 13, flex: '0 0 16px' }} />
                            <div {...dropProps(dep.id)} style={{ flex: 1, minWidth: 0, background: 'hsl(var(--background))', border: `1px solid ${dropTarget === dep.id ? 'hsl(var(--primary))' : 'hsl(var(--border))'}`, boxShadow: dropTarget === dep.id ? '0 0 0 1px hsl(var(--primary))' : 'none', borderRadius: 8, padding: 8 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                                <Editable companyId={companyId} unitId={dep.id} field="name" value={dep.name} bold />
                                <button title="Редагувати відділ" aria-label={`Редагувати відділ ${dep.name}`} onClick={() => setEditId(dep.id)} className="card-icon"><Icon name="edit" size={16} /></button>
                              </div>
                              <Editable companyId={companyId} unitId={dep.id} field="ckp" value={dep.ckp ?? ''} prefix="ЦКП: " small />
                              <HeadName unit={dep} members={members} />
                              {statOf(dep.id) && <Sparkline stat={statOf(dep.id)!} />}

                              {/* Секції — третій рівень. Своя спина, тонша: інакше
                                  на вузькій колонці рівні зливаються в одну кашу. */}
                              {sections.length > 0 && (
                                <div style={{ position: 'relative', marginTop: 6 }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {sections.map((sec, si) => (
                                      <div key={sec.id} style={{ display: 'flex', alignItems: 'flex-start', position: 'relative' }}>
                                        <div style={{ position: 'absolute', left: 5, top: -6, width: 1, background: LINE, ...(si === sections.length - 1 ? { height: 17 } : { bottom: 0 }) }} />
                                        <div style={{ width: 12, height: 1, background: LINE, marginTop: 10, flex: '0 0 12px' }} />
                                        <div {...dropProps(sec.id)} style={{ flex: 1, minWidth: 0, background: 'hsl(var(--card))', border: `1px solid ${dropTarget === sec.id ? 'hsl(var(--primary))' : 'hsl(var(--border))'}`, borderRadius: 6, padding: 6 }}>
                                          <Editable companyId={companyId} unitId={sec.id} field="name" value={sec.name} />
                                          <Editable companyId={companyId} unitId={sec.id} field="ckp" value={sec.ckp ?? ''} prefix="ЦКП: " small />
                                          <div style={{ marginTop: 3 }}>
                                            {childrenOf(sec.id, 'POST').map((p) => <PostChip key={p.id} p={p} />)}
                                            <AddPost parentId={sec.id} />
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              <div style={{ marginTop: 4 }}>
                                {dPosts.map((p) => <PostChip key={p.id} p={p} />)}
                                <AddPost parentId={dep.id} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div {...dropProps(d.id)} style={{ marginTop: 10, borderRadius: 8, padding: dropTarget === d.id ? 6 : 0, border: dropTarget === d.id ? '1px solid hsl(var(--primary))' : '1px solid transparent' }}>
                    {posts.length > 0 && <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginBottom: 4 }}>Посади:</div>}
                    {posts.map((p) => <PostChip key={p.id} p={p} />)}
                    <AddPost parentId={d.id} />
                    <AddDept divisionId={d.id} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* ── Смуга ЦКП відділень ──────────────────────────────────────────
              На плакатах Висоцького ЦКП стоїть окремим рядом під колонками, а не
              дрібним текстом усередині. Так його видно як обіцянку відділення,
              і порожній ЦКП одразу впадає в око. */}
          <div style={{ display: 'flex', gap: COL_GAP, alignItems: 'stretch', width: boardW, marginTop: 10 }}>
            {BOARD_ORDER.map((n) => {
              const d = byBoard(n);
              if (!d) return <div key={n} style={{ width: COL_W, flex: `0 0 ${COL_W}px` }} />;
              return (
                <div
                  key={d.id}
                  style={{
                    width: COL_W, flex: `0 0 ${COL_W}px`, boxSizing: 'border-box',
                    background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))',
                    borderTop: `2px solid ${PAEI_COLOR[DIVISION_PAEI[n]]}`, borderRadius: 8, padding: '8px 10px',
                  }}
                >
                  <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', letterSpacing: '0.04em', marginBottom: 2 }}>
                    ЦКП ВІДДІЛЕННЯ
                  </div>
                  <Editable companyId={companyId} unitId={d.id} field="ckp" value={d.ckp ?? ''} />
                </div>
              );
            })}
          </div>

          <div
            style={{
              width: boardW, boxSizing: 'border-box', marginTop: 10,
              background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))',
              borderRadius: 8, padding: '10px 14px', textAlign: 'center',
            }}
          >
            <span style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', letterSpacing: '0.04em' }}>ЦКП КОМПАНІЇ: </span>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {companyCkp || <span style={{ color: 'hsl(var(--muted-foreground))', fontWeight: 400 }}>не заповнено — асистент запише його після знайомства</span>}
            </span>
          </div>
          </div>
        </div>
      </div>

      {editId && units.find((u) => u.id === editId) && (
        <UnitEditor companyId={companyId} unit={units.find((u) => u.id === editId)!} units={units} members={members} onClose={() => setEditId(null)} />
      )}
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
      {openPostId && (() => {
        const post = units.find((u) => u.id === openPostId);
        return post ? (
          <PostPanel companyId={companyId} post={post} posts={units.filter((u) => u.type === 'POST')} people={peopleOf(post.id).map((h) => h.name)} onClose={() => setOpenPostId(null)} />
        ) : null;
      })()}
    </div>
  );
}

/** Керівник відділення чи відділу: лише імʼя; змінюють олівцем. */
function HeadName({ unit, members }: { unit: OrgUnit; members: Member[] }) {
  const head = members.find((m) => m.id === unit.headMemberId);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0', fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>
      <PersonIcon agent={head?.isAgent} vacant={!head} />
      {head ? (head.sessionName ? `сесія «${head.sessionName}»` : `${head.firstName} ${head.lastName ?? ''}`.trim()) : 'відповідального поки немає'}
    </div>
  );
}

/** Редактор відділу чи посади (олівець на картці). */
function UnitEditor({ companyId, unit, units, members, onClose }: { companyId: string; unit: OrgUnit; units: OrgUnit[]; members: Member[]; onClose: () => void }) {
  const isDivision = unit.type === 'DIVISION';
  const isDept = unit.type === 'DEPARTMENT';
  const hasHead = isDept || isDivision;
  const [name, setName] = useState(unit.name);
  const [ckp, setCkp] = useState(unit.ckp ?? '');
  const [head, setHead] = useState(unit.headMemberId ?? '');
  const [parent, setParent] = useState(unit.parentId ?? '');
  const [boss, setBoss] = useState(unit.reportsToUnitId ?? '');
  // Керівника посади вибираємо серед працівників: «імʼя — посада», бо в одного може бути кілька посад.
  const bosses = units.filter((u) => u.type === 'POST' && u.id !== unit.id).flatMap((u) => {
    const who = members.filter((m) => m.posts.some((p) => p.postUnitId === u.id)).map((m) => `${m.firstName} ${m.lastName ?? ''}`.trim()).join(', ');
    return who || u.id === unit.reportsToUnitId ? [{ id: u.id, label: `${who || 'вакансія'} — ${u.name}` }] : [];
  });
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const parents = units.filter((u) => u.type === 'DIVISION' || (!isDept && (u.type === 'DEPARTMENT' || u.type === 'SECTION')));
  const field = { width: '100%', boxSizing: 'border-box', background: 'hsl(var(--background))', color: 'inherit', border: '1px solid hsl(var(--border))', borderRadius: 8, padding: '8px 10px', fontSize: 14, marginTop: 4 } as const;
  const label = { display: 'block', fontSize: 12, color: 'hsl(var(--muted-foreground))', marginTop: 10 } as const;

  const save = () => start(async () => {
    try {
      await updateOrgUnit(companyId, unit.id, {
        name: name.trim(),
        ckp,
        ...(hasHead && { headMemberId: head || null }),
        ...(!hasHead && boss !== (unit.reportsToUnitId ?? '') && { reportsToUnitId: boss || null }),
        ...(!isDivision && parent && parent !== unit.parentId && { parentId: parent }),
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  });

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px, 100%)', background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 12, padding: 18 }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{isDivision ? 'Редагувати відділення' : isDept ? 'Редагувати відділ' : 'Редагувати посаду'}</div>
        <label style={label}>Назва<input value={name} onChange={(e) => setName(e.target.value)} style={field} /></label>
        <label style={label}>ЦКП<textarea rows={3} value={ckp} onChange={(e) => setCkp(e.target.value)} style={field} /></label>
        {!isDivision && (
          <label style={label}>
            {isDept ? 'Відділення' : 'Де стоїть'}
            <select value={parent} onChange={(e) => setParent(e.target.value)} style={field}>
              {parents.map((u) => <option key={u.id} value={u.id}>{u.type === 'DIVISION' ? `${u.boardNo}. ${u.name}` : `— ${u.name}`}</option>)}
            </select>
          </label>
        )}
        {!hasHead && (
          <label style={label}>
            Керівник
            <select value={boss} onChange={(e) => setBoss(e.target.value)} style={field}>
              <option value="">Керівника поки немає</option>
              {bosses.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </label>
        )}
        {hasHead && (
          <label style={label}>
            Відповідальний
            <select value={head} onChange={(e) => setHead(e.target.value)} style={field}>
              <option value="">не призначено</option>
              {members.map((m) => <option key={m.id} value={m.id}>{`${m.firstName} ${m.lastName ?? ''}`.trim()}</option>)}
            </select>
          </label>
        )}
        {error && <div style={label}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ ...field, width: 'auto', cursor: 'pointer' }}>Скасувати</button>
          <button disabled={pending || !name.trim()} onClick={save} style={{ background: 'hsl(var(--primary))', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 14, cursor: 'pointer', marginTop: 4 }}>{pending ? 'Зберігаю…' : 'Зберегти'}</button>
        </div>
      </div>
    </div>
  );
}

function Editable({ companyId, unitId, field, value, bold, small, prefix }: { companyId: string; unitId: string; field: 'name' | 'ckp'; value: string; bold?: boolean; small?: boolean; prefix?: string }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  const [pending, start] = useTransition();

  const save = () => {
    setEditing(false);
    // для name прибираємо префікс "N. " якщо був
    const clean = field === 'name' ? val.replace(/^\d+\.\s*/, '') : val;
    if (clean !== value.replace(/^\d+\.\s*/, '')) start(() => updateOrgUnit(companyId, unitId, { [field]: clean }));
  };

  const base = { fontSize: bold ? 13 : small ? 10.5 : 12, fontWeight: bold ? 700 : small ? 400 : 500, color: small ? 'hsl(var(--muted-foreground))' : 'hsl(var(--foreground))' } as const;

  if (editing) {
    return (
      <input
        autoFocus
        value={val}
        disabled={pending}
        onChange={(e) => setVal(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setVal(value); setEditing(false); } }}
        style={{ ...base, background: 'hsl(var(--background))', border: '1px solid hsl(var(--primary))', borderRadius: 5, padding: '2px 5px', width: '95%' }}
      />
    );
  }
  return (
    <div onClick={() => { setVal(value); setEditing(true); }} title="Клікни, щоб редагувати" style={{ ...base, cursor: 'text', margin: small ? '2px 0 0' : 0 }}>
      {prefix}{value || <span style={{ color: 'hsl(var(--muted-foreground))' }}>—</span>}
    </div>
  );
}
