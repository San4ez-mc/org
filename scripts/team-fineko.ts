/** FINEKO: боти продажу як працівники з показниками, тестувальник і процес розробки, написання «FINEKO». Повторний запуск безпечний. */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';
const DATE = '2026-12-29';

const DIFF_TESTER = 'Чим відрізняється від «Контролера якості»: тестувальник перевіряє фічі й код, які зробили кодери (чи все працює як треба). Рекламні звʼязки (креатив, лендінг, воронку, піксель) перевіряє Контролер якості звʼязок.';
const DIFF_CONTROLLER = 'Чим відрізняється від «Тестувальника»: контролер перевіряє рекламні звʼязки (креатив, лендінг, воронку, піксель і результати тестів). Фічі й код після кодерів тестує Тестувальник.';

const TESTER = `Посада: Тестувальник. Відділення кваліфікації, відділ контролю якості. Виконує окрема сесія-працівник «Тестувальник».
ЦКП: перевірені фічі, які працюють як треба в користувача.

Коли працюєш: кодер виконав задачу й передав її тобі з описом: що зроблено, де перевірити, як має працювати.
Що перевіряєш:
1. Фіча робить те, що просили в задачі.
2. Основний шлях користувача від початку до кінця.
3. Помилкові й порожні випадки: порожні поля, неправильні дані, повторне натискання, немає доступу.
4. Телефон і компʼютер, світла й темна тема за «UX-правилами FINEKO».
5. Нічого поруч не зламалося; в консолі й логах немає помилок.

Вердикт: «готово» або «назад кодеру» з описом помилок: кроки відтворення, що очікував, що сталося. Чого не вдалося перевірити, напиши прямо.
Код не виправляєш і нічого не викладаєш на сервер. На живих даних нічого не видаляєш і не надсилаєш людям; тестуєш на тестових даних.
Бачиш і використовуєш лише свої інструкції та загальні інструкції компанії.

${DIFF_TESTER}`;

async function main() {
  const units = () => prisma.orgUnit.findMany({ where: { companyId } });
  const all = await units();
  const ensurePost = async (parentId: string, name: string, ckp: string) =>
    all.find((u) => u.type === 'POST' && u.name === name) ?? (await prisma.orgUnit.create({ data: { companyId, type: 'POST', parentId, name, ckp } }));
  const ensureMember = async (firstName: string, postUnitId: string, sessionName?: string) => {
    const member = (await prisma.member.findFirst({ where: { companyId, firstName } })) ?? (await prisma.member.create({ data: { companyId, firstName, sessionName, isAgent: true } }));
    await prisma.memberPost.upsert({ where: { memberId_postUnitId: { memberId: member.id, postUnitId } }, create: { memberId: member.id, postUnitId }, update: { removedAt: null } });
  };

  // ── Боти продажу у відділенні поширення, з показниками воронки ──
  const sales = all.find((u) => u.type === 'POST' && u.name.startsWith('Бот-продавець: Карта'))!.parentId!;
  const BOTS = [
    { post: 'Бот-продавець: FINEKO CRM', member: 'Ден FINEKO CRM (воронка sell-crm)', ckp: 'Продажі FINEKO CRM', stats: [['Розмови', 0], ['Ліди', 0], ['Продажі', 0]] },
    // Підтверджених оплат у сесіях бота не знайшли, тому «Продажі» без значення.
    { post: 'Бот-продавець: фінансовий курс', member: 'Бот продажу фінансового курсу (bot-sales-spin)', ckp: 'Продажі курсу «Фінансова система»', stats: [['Розмови', 28], ['Ліди', 8], ['Продажі', null]] },
  ] as const;
  for (const bot of BOTS) {
    const unit = await ensurePost(sales, bot.post, bot.ckp);
    await ensureMember(bot.member, unit.id);
    for (const [name, value] of bot.stats) {
      if (!(await prisma.statistic.findFirst({ where: { orgUnitId: unit.id, name } }))) {
        await prisma.statistic.create({ data: { companyId, orgUnitId: unit.id, name, unit: 'шт', points: value === null ? [] : [{ date: DATE, value }] } });
      }
    }
  }

  // ── Тестувальник ──
  const controller = all.find((u) => u.type === 'POST' && u.name.startsWith('Контролер якості'))!;
  const tester = await ensurePost(controller.parentId!, 'Тестувальник', 'Перевірені фічі, які працюють як треба в користувача');
  await ensureMember('Сесія «Тестувальник»', tester.id, 'Тестувальник');
  const coo = all.find((u) => u.type === 'POST' && u.name === 'Операційний директор')!;
  const ux = await prisma.instruction.findFirstOrThrow({ where: { companyId, title: 'UX-правила FINEKO' } });
  if (!ux.accessPostIds.includes(tester.id)) await prisma.instruction.update({ where: { id: ux.id }, data: { accessPostIds: [...ux.accessPostIds, tester.id] } });
  const instruction = (await prisma.instruction.findFirst({ where: { companyId, postUnitId: tester.id, title: { startsWith: 'Інструкція' } } }))
    ?? (await prisma.instruction.create({ data: { companyId, postUnitId: tester.id, title: 'Інструкція: Тестувальник', body: TESTER, accessPostIds: [tester.id, coo.id], status: 'DRAFT' } }));
  const checker = await prisma.instruction.findFirstOrThrow({ where: { companyId, postUnitId: controller.id, title: { startsWith: 'Інструкція' } } });
  if (!checker.body?.includes('«Тестувальника»')) await prisma.instruction.update({ where: { id: checker.id }, data: { body: `${checker.body}\n\n${DIFF_CONTROLLER}`, version: { increment: 1 } } });

  // ── Процес розробки ──
  const PROCESS = 'Розробка фічі: кодер → тестувальник';
  if (!(await prisma.process.findFirst({ where: { companyId, name: PROCESS } }))) {
    const step = (p: { id: string; name: string } | null, action: string, result: string, instructionIds: string[] = [], who?: string) => ({ postUnitId: p?.id, postTitle: p?.name ?? who, action, result, instructionIds });
    await prisma.process.create({
      data: {
        companyId, name: PROCESS, description: 'Задача вважається готовою лише після перевірки тестувальником.', ownerUnitId: coo.id, instructionIds: [],
        steps: [
          step(coo, 'Поставити задачу кодеру', 'Задача з описом, як має працювати'),
          step(null, 'Виконати задачу й передати тестувальнику: що зроблено, де перевірити, як має працювати', 'Фіча готова до перевірки', [ux.id], 'Кодер, який виконує задачу'),
          step(tester, 'Протестувати фічу', 'Вердикт «готово» або «назад кодеру» з описом помилок', [instruction.id, ux.id]),
          step(null, 'Якщо є помилки: виправити й знову передати тестувальнику', 'Виправлена фіча', [], 'Кодер, який виконує задачу'),
          step(coo, 'Прийняти готову фічу', 'Задача закрита'),
        ],
      },
    });
  }

  // ── FINEKO завжди через K і великими ──
  const fix = (s: string) => s.replace(/\b(Fineco|FINECO|Fineko)\b(?!\.)/g, 'FINEKO');
  let fixed = 0;
  const sweep = async (rows: { id: string }[], keys: string[], update: (id: string, data: Record<string, string>) => Promise<unknown>) => {
    for (const row of rows as ({ id: string } & Record<string, unknown>)[]) {
      const data = Object.fromEntries(keys.flatMap((k) => (typeof row[k] === 'string' && fix(row[k] as string) !== row[k] ? [[k, fix(row[k] as string)]] : [])));
      if (Object.keys(data).length) { await update(row.id, data); fixed++; }
    }
  };
  await sweep(await units(), ['name', 'ckp'], (id, data) => prisma.orgUnit.update({ where: { id }, data }));
  await sweep(await prisma.member.findMany({ where: { companyId } }), ['firstName', 'lastName'], (id, data) => prisma.member.update({ where: { id }, data }));
  await sweep(await prisma.instruction.findMany({ where: { companyId } }), ['title', 'body'], (id, data) => prisma.instruction.update({ where: { id }, data }));
  await sweep(await prisma.process.findMany({ where: { companyId } }), ['name', 'description'], (id, data) => prisma.process.update({ where: { id }, data }));
  await sweep(await prisma.orgFunction.findMany({ where: { companyId } }), ['name'], (id, data) => prisma.orgFunction.update({ where: { id }, data }));

  for (const summary of [
    '«Інструкція: Тестувальник»: нова. Для тестувальника й операційного директора: тестує фічі після кодерів, повертає «готово» або «назад кодеру» з описом помилок.',
    '«Інструкція: Контролер якості звʼязок»: додано відмінність від тестувальника (контролер перевіряє лише рекламні звʼязки).',
    '«UX-правила FINEKO»: доступ додано тестувальнику.',
  ]) {
    if (!(await prisma.changeLog.findFirst({ where: { companyId, summary } }))) await prisma.changeLog.create({ data: { companyId, entity: 'instruction', action: 'update', summary, author: 'сесія орг.платформа' } });
  }
  console.log('OK | написання виправлено в записах:', fixed);
}

main().finally(() => prisma.$disconnect());
