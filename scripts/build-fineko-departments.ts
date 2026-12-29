/**
 * FINEKO: 21 канонічний відділ (+ «Відділ розробки»), відповідальні, посади по відділах
 * та інструкція з побудови оргструктури у відділенні побудови. Ідемпотентно.
 * Запуск: DATABASE_URL=... tsx scripts/build-fineko-departments.ts
 */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';
import { CANONICAL_DIVISIONS, TYPICAL_DEPARTMENTS } from '@platform/org-template';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO
const DEV = 'Відділ розробки';

const CEO = 'Олександр';
const COO = 'Claude (Claude Duet)';
const ADS = 'Сесія «AI-керована реклама Facebook»';
const SMM = 'Сесія «Контент платформа»';
const FLOWS = 'Сесія «flows - воронки»';
const ORG = 'Сесія «орг.платформа»';

// Відповідальні за відділи з посадами. Решту відділів тримає вищий керівник:
// у 7-му відділенні власник, в інших операційний директор.
const HEADS: Record<string, string> = {
  'Відділ направлення і персоналу': ORG,
  'Відділ просування': ADS,
  'Відділ продаж': ADS,
  [DEV]: FLOWS,
  'Відділ зв\'язків з громадськістю': SMM,
};

// Посада → відділ.
const PLACE: Record<string, string> = {
  'Генеральний директор': 'Офіс директора',
  'Операційний директор': 'Офіс директора',
  'Маркетолог': 'Відділ просування',
  'Бот-продавець: Карта автоматизації': 'Відділ продаж',
  'Бот-продавець: ШІ-продавець для експертів': 'Відділ продаж',
  'Бот-кваліфікатор: Instagram-магазини': 'Відділ продаж',
  'Інженер воронок і ботів (пропозиція)': DEV,
  'Розробник лендінгів (пропозиція)': DEV,
  'Адміністратор орг-платформи (пропозиція)': DEV,
  'SMM': 'Відділ зв\'язків з громадськістю',
  'Коментатор Threads (KIRO та автоматизація)': 'Відділ зв\'язків з громадськістю',
};

const ORG_POST = 'Відповідальний за оргструктуру (пропозиція)';

async function main() {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  if (company?.name !== 'FINEKO') throw new Error('Компанію FINEKO не знайдено');
  const member = async (name: string) => {
    const m = await prisma.member.findFirst({ where: { companyId, firstName: name } });
    if (!m) throw new Error(`Немає працівника: ${name}`);
    return m;
  };

  const deptId = new Map<string, string>();
  for (const d of CANONICAL_DIVISIONS) {
    const division = await prisma.orgUnit.findFirst({ where: { companyId, type: 'DIVISION', boardNo: d.boardNo } });
    if (!division) throw new Error(`Немає відділення ${d.boardNo}`);
    const list = [
      ...d.departments.map((x) => ({ name: x.name, ckp: x.ckp, boardNo: x.boardNo as number | null, origin: 'CANONICAL' })),
      ...TYPICAL_DEPARTMENTS.filter((x) => x.name === DEV && x.divisionBoardNo === d.boardNo).map((x) => ({ name: x.name, ckp: x.ckp, boardNo: null, origin: 'TYPICAL' })),
    ];
    for (const [i, x] of list.entries()) {
      let unit = await prisma.orgUnit.findFirst({ where: { companyId, type: 'DEPARTMENT', name: x.name } });
      if (!unit) {
        const head = await member(HEADS[x.name] ?? (d.boardNo === 7 ? CEO : COO));
        unit = await prisma.orgUnit.create({
          data: { companyId, parentId: division.id, type: 'DEPARTMENT', name: x.name, ckp: x.ckp, boardNo: x.boardNo, origin: x.origin, orderNo: i, headMemberId: head.id },
        });
      }
      deptId.set(x.name, unit.id);
    }
  }

  // Посада, що веде оргструктуру, у відділенні побудови (друга роль сесії орг.платформа).
  const home = deptId.get('Відділ направлення і персоналу')!;
  let orgPost = await prisma.orgUnit.findFirst({ where: { companyId, type: 'POST', name: ORG_POST } });
  orgPost ??= await prisma.orgUnit.create({
    data: { companyId, parentId: home, type: 'POST', name: ORG_POST, ckp: 'Актуальна оргструктура: у кожній функції є відповідальний, посада та інструкція', holderName: ORG, isVacant: false },
  });
  const orgMember = await member(ORG);
  await prisma.memberPost.upsert({
    where: { memberId_postUnitId: { memberId: orgMember.id, postUnitId: orgPost.id } },
    create: { memberId: orgMember.id, postUnitId: orgPost.id },
    update: {},
  });

  for (const [post, dept] of Object.entries(PLACE)) {
    const unit = await prisma.orgUnit.findFirst({ where: { companyId, type: 'POST', name: post } });
    if (!unit) throw new Error(`Немає посади: ${post}`);
    // Переносимо лише те, що ще висить прямо на відділенні: пізніші переноси не чіпаємо.
    const parent = await prisma.orgUnit.findUnique({ where: { id: unit.parentId! } });
    if (parent?.type === 'DIVISION') await prisma.orgUnit.update({ where: { id: unit.id }, data: { parentId: deptId.get(dept)! } });
  }

  const readers = await prisma.orgUnit.findMany({
    where: { companyId, type: 'POST', name: { in: ['Генеральний директор', 'Операційний директор', 'Адміністратор орг-платформи (пропозиція)'] } },
    select: { id: true },
  });
  const title = 'Як будувати й вести оргструктуру (Хаббард, Висоцький)';
  const data = {
    body: readFileSync('МЕТОДИКА_ОРГСТРУКТУРИ.md', 'utf8'),
    source: 'МЕТОДИКА_ОРГСТРУКТУРИ.md (матеріали платформи та відкриті джерела)',
    accessPostIds: [orgPost.id, ...readers.map((r) => r.id)],
  };
  const found = await prisma.instruction.findFirst({ where: { companyId, postUnitId: orgPost.id, title } });
  if (!found) await prisma.instruction.create({ data: { ...data, companyId, postUnitId: orgPost.id, title } });
  else await prisma.instruction.update({ where: { id: found.id }, data: { ...data, version: { increment: 1 } } });

  await prisma.changeLog.create({
    data: { companyId, entity: 'structure', action: 'update', summary: 'Заведено відділи з відповідальними, посади розкладено по відділах', author: 'сесія орг.платформа' },
  });
  console.log('OK: відділів', deptId.size, 'посад', Object.keys(PLACE).length + 1);
}

main().finally(() => prisma.$disconnect());
