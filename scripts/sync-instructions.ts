/**
 * Переносить тексти інструкцій із JSON-файла {"назва": "текст"} у базу FINEKO.
 * Тексти в репозиторії не зберігаються. Запуск: tsx scripts/sync-instructions.ts <payload.json>
 * payload: { bodies, create: [{title, division, access: [назви посад]}], processes: [{name, steps, instructionTitles}], changes: [] }
 */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';

async function main() {
  const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const units = await prisma.orgUnit.findMany({ where: { companyId } });
  const post = (name: string) => {
    const u = units.find((x) => x.type === 'POST' && x.name === name);
    if (!u) throw new Error(`немає посади ${name}`);
    return u.id;
  };

  for (const c of p.create) {
    if (await prisma.instruction.findFirst({ where: { companyId, title: c.title } })) continue;
    const division = units.find((u) => u.type === 'DIVISION' && u.boardNo === c.division)!;
    await prisma.instruction.create({ data: { companyId, postUnitId: division.id, title: c.title, body: p.bodies[c.title], accessPostIds: c.access.map(post), status: 'DRAFT' } });
    console.log('створено:', c.title);
  }

  for (const [title, body] of Object.entries(p.bodies as Record<string, string>)) {
    const rows = await prisma.instruction.findMany({ where: { companyId, title } });
    if (rows.length !== 1) throw new Error(`«${title}»: знайдено ${rows.length}`);
    if (rows[0].body === body) continue;
    await prisma.instruction.update({ where: { id: rows[0].id }, data: { body, version: { increment: 1 } } });
    console.log('оновлено:', title, rows[0].body?.length, '->', body.length);
  }

  for (const pr of p.processes) {
    const row = await prisma.process.findFirstOrThrow({ where: { companyId, name: pr.name } });
    const steps = pr.steps.map((s: { postTitle: string; postUnitId?: string }) => ({ ...s, postUnitId: post(s.postTitle) }));
    const extra = await prisma.instruction.findMany({ where: { companyId, title: { in: pr.instructionTitles } } });
    await prisma.process.update({ where: { id: row.id }, data: { steps, instructionIds: [...new Set([...row.instructionIds, ...extra.map((i) => i.id)])] } });
    console.log('процес:', pr.name, 'кроків', steps.length);
  }

  for (const summary of p.changes as string[]) {
    if (await prisma.changeLog.findFirst({ where: { companyId, summary } })) continue;
    await prisma.changeLog.create({ data: { companyId, entity: 'instruction', action: 'update', summary, author: 'сесія орг.платформа' } });
  }
}

main().finally(() => prisma.$disconnect());
