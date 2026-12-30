/** FINEKO: «Контролер якості» → «Контролер якості маркетингу» скрізь, крім історії журналу. Повторний запуск безпечний. */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';
const fix = (s: string) => s.replace(/([Кк]онтрол(?:ер|ера|еру|ером)) якості(?! маркетингу)(?: зв[ʼ'’]язок)?/g, '$1 якості маркетингу');

type Row = { id: string } & Record<string, unknown>;
let count = 0;

async function sweep(rows: unknown[], keys: string[], update: (id: string, data: Record<string, unknown>) => Promise<unknown>) {
  for (const row of rows as Row[]) {
    const data: Record<string, unknown> = {};
    for (const k of keys) {
      const before = row[k];
      if (before === null || before === undefined) continue;
      const after = typeof before === 'string' ? fix(before) : JSON.parse(fix(JSON.stringify(before)));
      if (JSON.stringify(after) !== JSON.stringify(before)) data[k] = after;
    }
    if (Object.keys(data).length) { await update(row.id, data); count++; }
  }
}

async function main() {
  const where = { companyId };
  await sweep(await prisma.orgUnit.findMany({ where }), ['name', 'ckp'], (id, data) => prisma.orgUnit.update({ where: { id }, data }));
  await sweep(await prisma.member.findMany({ where }), ['firstName', 'sessionName'], (id, data) => prisma.member.update({ where: { id }, data }));
  await sweep(await prisma.instruction.findMany({ where }), ['title', 'body'], (id, data) => prisma.instruction.update({ where: { id }, data }));
  await sweep(await prisma.process.findMany({ where }), ['name', 'description', 'steps', 'graph'], (id, data) => prisma.process.update({ where: { id }, data }));
  await sweep(await prisma.orgFunction.findMany({ where }), ['name'], (id, data) => prisma.orgFunction.update({ where: { id }, data }));

  const summary = 'Посаду «Контролер якості звʼязок» перейменовано на «Контролер якості маркетингу». Оновлено назву в його інструкції та згадки в інших інструкціях і процесах; обовʼязки не змінились.';
  if (!(await prisma.changeLog.findFirst({ where: { companyId, summary } }))) await prisma.changeLog.create({ data: { companyId, entity: 'instruction', action: 'update', summary, author: 'сесія орг.платформа' } });

  console.log('змінено записів:', count);
  const rows = await prisma.instruction.findMany({ where, select: { title: true, body: true } });
  console.log('інструкції зі згадкою:', rows.filter((r) => `${r.title} ${r.body}`.includes('якості маркетингу')).map((r) => r.title).join('; '));
  for (const f of await prisma.orgFunction.findMany({ where, include: { unit: { select: { name: true } } } })) if (f.unit?.name.includes('маркетингу') && f.unit.name.startsWith('Контролер')) console.log('функція:', f.name);
}

main().finally(() => prisma.$disconnect());
