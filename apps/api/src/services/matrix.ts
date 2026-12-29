/**
 * Матриця функцій і все, що виводиться з оргструктури. Назви тут ніде не зберігаються:
 * функції й кроки процесів посилаються на посаду за id, тож перейменування чи новий
 * виконавець одразу видно всюди.
 */
import { prisma } from '@platform/db';

type Unit = { id: string; parentId: string | null; type: string; name: string; ckp: string | null; boardNo: number | null; headMemberId: string | null };

async function structure(companyId: string) {
  const [units, members] = await Promise.all([
    prisma.orgUnit.findMany({ where: { companyId }, orderBy: [{ boardNo: 'asc' }, { orderNo: 'asc' }] }),
    prisma.member.findMany({ where: { companyId }, include: { posts: { where: { removedAt: null } } } }),
  ]);
  const byId = new Map<string, Unit>(units.map((u) => [u.id, u]));
  const up = (id: string | null, type: string) => {
    for (let u = id ? byId.get(id) : undefined, n = 0; u && n < 8; u = u.parentId ? byId.get(u.parentId) : undefined, n++) if (u.type === type) return u;
    return undefined;
  };
  const nameOf = (m: { firstName: string; lastName: string | null }) => `${m.firstName} ${m.lastName ?? ''}`.trim();
  const holders = (postId: string) =>
    members.filter((m) => m.posts.some((p) => p.postUnitId === postId)).map((m) => ({ name: nameOf(m), isAgent: m.isAgent, sessionName: m.sessionName }));
  const headName = (id: string | null) => {
    const m = members.find((x) => x.id === id);
    return m ? nameOf(m) : null;
  };
  return { units, byId, up, holders, headName };
}

export async function functionMatrix(companyId: string) {
  const [{ byId, up, holders }, functions] = await Promise.all([
    structure(companyId),
    prisma.orgFunction.findMany({ where: { companyId }, include: { process: { select: { id: true, name: true } } }, orderBy: [{ orderNo: 'asc' }, { name: 'asc' }] }),
  ]);
  return functions.map((f) => {
    const post = f.unitId ? byId.get(f.unitId) : undefined;
    const division = up(f.unitId, 'DIVISION');
    const department = up(f.unitId, 'DEPARTMENT');
    return {
      id: f.id,
      name: f.name,
      proposed: f.proposed,
      post: post ? { id: post.id, name: post.name } : null,
      department: department ? { id: department.id, name: department.name } : null,
      division: division ? { id: division.id, boardNo: division.boardNo, name: division.name } : null,
      executors: post ? holders(post.id) : [],
      process: f.process,
    };
  });
}

/** Склад відділення чи відділу на зараз: дописується до інструкції при читанні. */
export async function compositions(companyId: string): Promise<Map<string, string>> {
  const { units, headName } = await structure(companyId);
  const out = new Map<string, string>();
  const children = (id: string, type: string) => units.filter((u) => u.parentId === id && u.type === type);
  for (const u of units) {
    if (u.type !== 'DIVISION' && u.type !== 'DEPARTMENT') continue;
    const lines = [`ЦКП: ${u.ckp ?? '—'}`, `${u.type === 'DIVISION' ? 'Керівник' : 'Відповідальний'}: ${headName(u.headMemberId) ?? 'поки немає'}`];
    if (u.type === 'DIVISION') {
      lines.push('', 'Відділи:', ...children(u.id, 'DEPARTMENT').map((d) => `- ${d.name}\n  ЦКП: ${d.ckp ?? '—'}\n  Відповідальний: ${headName(d.headMemberId) ?? 'поки немає'}`));
    } else {
      lines.push('', 'Посади:', ...children(u.id, 'POST').map((p) => `- ${p.name}`));
    }
    out.set(u.id, lines.join('\n'));
  }
  return out;
}

/** У кроків процесу назва посади береться з оргструктури за id; без id лишається як записана. */
export function freshSteps(steps: unknown, posts: { id: string; name: string }[]) {
  if (!Array.isArray(steps)) return steps;
  return (steps as { postUnitId?: string; postTitle?: string }[]).map((s) => {
    const post = posts.find((p) => p.id === s.postUnitId);
    return post ? { ...s, postTitle: post.name } : s;
  });
}

/** Під час збереження привʼязуємо крок до посади за її назвою. */
export function linkSteps(steps: { postUnitId?: string; postTitle?: string }[], posts: { id: string; name: string }[]) {
  return steps.map((s) => {
    const post = posts.find((p) => p.name === s.postTitle?.trim());
    return { ...s, postUnitId: post?.id };
  });
}
