/** FINEKO: «UX-правила» для всіх, хто кодить, і вимога читати їх перед змінами інтерфейсу. */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO
const TITLE = 'UX-правила FINEKO';
const RULE = 'ОБОВʼЯЗКОВО: перед кожною зміною інтерфейсу спершу прочитати «UX-правила FINEKO».';
const DEV_POSTS = ['Інженер воронок', 'Розробник лендінгів', 'Адміністратор орг-платформи', 'Розробник контент-платформи', 'Розробник платформи Ads', 'Розробник таск-трекера', 'Розробник CRM'];

async function main() {
  const units = await prisma.orgUnit.findMany({ where: { companyId } });
  const posts = DEV_POSTS.map((n) => {
    const found = units.find((u) => u.type === 'POST' && u.name.startsWith(n));
    if (!found) throw new Error(`Немає посади: ${n}`);
    return found;
  });
  const divisions = [1, 4].map((n) => units.find((u) => u.type === 'DIVISION' && u.boardNo === n)!);

  const body = readFileSync('UX_ПРАВИЛА_FINEKO.md', 'utf8').replace(/\r\n/g, '\n');
  const data = { body, status: 'ACTIVE' as const, source: 'UX_ПРАВИЛА_FINEKO.md', accessPostIds: posts.map((p) => p.id) };
  const found = await prisma.instruction.findFirst({ where: { companyId, title: TITLE } });
  if (!found) await prisma.instruction.create({ data: { ...data, companyId, title: TITLE, postUnitId: divisions[0].id } });
  else if (found.body !== body) await prisma.instruction.update({ where: { id: found.id }, data: { body, version: { increment: 1 } } });

  // Правило дописуємо в інструкції посад розробки та обох відділень, де вона ведеться.
  const targets = await prisma.instruction.findMany({ where: { companyId, postUnitId: { in: [...posts, ...divisions].map((u) => u.id) }, title: { not: TITLE } } });
  let changed = 0;
  for (const i of targets) {
    if (i.body?.includes(RULE)) continue;
    await prisma.instruction.update({ where: { id: i.id }, data: { body: `${RULE}\n\n${i.body ?? ''}`, version: { increment: 1 } } });
    changed++;
  }
  // Технічне відділення бачить правила через доступ посад; власних посад розробки там ще немає.
  await prisma.changeLog.create({ data: { companyId, entity: 'instruction', action: 'update', summary: 'Додано «UX-правила FINEKO»', author: 'сесія орг.платформа' } });
  console.log('OK: правило дописано в', changed, 'інструкцій із', targets.length);
}

main().finally(() => prisma.$disconnect());
