/**
 * FINEKO: назви сесій агентів, матриця функцій, два бізнес-процеси й стратегія маркетингу.
 * Запуск: tsx scripts/matrix-fineko.ts [strategy.md]
 */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO

// функція → посада (null: відповідального ще немає)
const FUNCTIONS: [string, string | null][] = [
  ['Ставити цілі та напрям компанії', 'Генеральний директор'],
  ['Приймати завдання і передавати виконавцям', 'Операційний директор'],
  ['Вести оргструктуру, матрицю функцій та інструкції', 'Відповідальний за оргструктуру (пропозиція)'],
  ['Розробляти й лагодити орг-платформу', 'Адміністратор орг-платформи (пропозиція)'],
  ['Розробляти платформу воронок і ботів (flows)', 'Інженер воронок і ботів (пропозиція)'],
  ['Робити лендінги та їх адмінку', 'Розробник лендінгів (пропозиція)'],
  ['Розробляти контент-платформу', 'Розробник контент-платформи (пропозиція)'],
  ['Розробляти платформу Ads', 'Розробник платформи Ads (пропозиція)'],
  ['Розробляти таск-трекер', 'Розробник таск-трекера (пропозиція)'],
  ['Розробляти CRM', 'Розробник CRM (пропозиція)'],
  ['Визначати стратегію маркетингу та аватари', 'Маркетолог-стратег'],
  ['Пропускати нові звʼязки через фільтр', 'Маркетолог-стратег'],
  ['Налаштовувати таргет і запускати рекламу', 'Таргетолог'],
  ['Робити рекламні креативи', 'Креативник'],
  ['Перевіряти звʼязку перед запуском', 'Контролер якості звʼязок'],
  ['Аналізувати ціну ліда і продажу', 'Аналітик реклами'],
  ['Продавати карту автоматизації в боті', 'Бот-продавець: Карта автоматизації'],
  ['Продавати ШІ-продавця експертам', 'Бот-продавець: ШІ-продавець для експертів'],
  ['Кваліфікувати Instagram-магазини', 'Бот-кваліфікатор: Instagram-магазини'],
  ['Вести соцмережі та контент', 'SMM'],
  ['Коментувати Threads (KIRO та автоматизація)', 'Коментатор Threads (KIRO та автоматизація)'],
  ['Виставляти рахунки і приймати оплати', null],
  ['Вести облік грошей і витрат', null],
  ['Виконувати замовлення клієнтів', null],
  ['Відповідати на питання клієнтів після запуску', null],
  ['Навчати працівників і агентів', null],
  ['Шукати й вести партнерів', null],
];

type Step = [post: string, action: string, result: string];
const PROCESSES: { name: string; description: string; steps: Step[] }[] = [
  {
    name: 'Від продукту до запуску реклами',
    description: 'Порядок роботи над рекламою зі слів власника; виконавців кроків запропонувала сесія.',
    steps: [
      ['Маркетолог-стратег', 'Взяти продукт з Ads і придумати аватарів', 'Список аватарів під продукт'],
      ['Креативник', 'Під кожного аватара зробити креативи, лендінг чи воронку', 'Накидки звʼязок'],
      ['Маркетолог-стратег', 'Відібрати звʼязки: найбільше продажів за найменший бюджет', 'Звʼязки, внесені в Ads'],
      ['Таргетолог', 'Перевірити піксель і всі події. Немає пікселя: нічого не запускаємо', 'Події правильно відстежуються'],
      ['Контролер якості звʼязок', 'Протестувати креатив, лендінг і воронку під аватара', 'Допуск до запуску або повернення на доопрацювання'],
      ['Таргетолог', 'Запустити рекламу', 'Звʼязка в роботі'],
      ['Аналітик реклами', 'Раз на 3 години перевіряти ціну ліда і продажу', 'Рішення: лишати чи зупиняти'],
    ],
  },
  {
    name: 'Завдання від керівника',
    description: 'Як COO передає завдання виконавцю за матрицею функцій.',
    steps: [
      ['Операційний директор', 'Отримати завдання і звірити з інструкціями', 'Суперечність є: спитати, змінити інструкцію чи рішення'],
      ['Операційний директор', 'Знайти функцію в матриці', 'Відповідальна посада і її сесія'],
      ['Операційний директор', 'Передати завдання в сесію виконавця', 'Виконавець прийняв завдання'],
      ['Операційний директор', 'Прийняти результат і доповісти генеральному директору', 'Короткий звіт'],
    ],
  },
];

async function main() {
  for (const m of await prisma.member.findMany({ where: { companyId } })) {
    const session = /^Сесія «(.+)»$/.exec(m.firstName)?.[1];
    if (session && !m.sessionName) await prisma.member.update({ where: { id: m.id }, data: { sessionName: session } });
  }
  const posts = await prisma.orgUnit.findMany({ where: { companyId, type: 'POST' }, select: { id: true, name: true } });
  const post = (name: string) => {
    const found = posts.find((p) => p.name === name) ?? posts.find((p) => p.name.startsWith(name));
    if (!found) throw new Error(`Немає посади: ${name}`);
    return found;
  };

  const processId: Record<string, string> = {};
  for (const p of PROCESSES) {
    const steps = p.steps.map(([who, action, result]) => ({ postUnitId: post(who).id, postTitle: post(who).name, action, result }));
    const found = await prisma.process.findFirst({ where: { companyId, name: p.name } });
    processId[p.name] = (found ?? (await prisma.process.create({ data: { companyId, name: p.name, description: p.description, steps } }))).id;
  }

  // Заповнюємо лише порожню матрицю: правки власника не перезаписуємо.
  if (!(await prisma.orgFunction.count({ where: { companyId } }))) {
    const ads = new Set(['Маркетолог-стратег', 'Таргетолог', 'Креативник', 'Контролер якості звʼязок', 'Аналітик реклами']);
    await prisma.orgFunction.createMany({
      data: FUNCTIONS.map(([name, who], i) => ({
        companyId, name, orderNo: i, proposed: true,
        unitId: who ? post(who).id : null,
        processId: who && ads.has(who) ? processId[PROCESSES[0].name] : name.startsWith('Приймати завдання') ? processId[PROCESSES[1].name] : null,
      })),
    });
  }

  if (process.argv[2]) {
    const text = readFileSync(process.argv[2], 'utf8').replace(/\r\n/g, '\n');
    const found = await prisma.instruction.findFirst({ where: { companyId, title: 'Стратегія маркетингу' } });
    if (found?.body?.includes('текст напише сесія')) {
      const head = found.body.split('СТРАТЕГІЯ')[0];
      await prisma.instruction.update({
        where: { id: found.id },
        data: { body: `${head}${text}`, source: 'ads/СТРАТЕГІЯ-маркетингу-FINEKO.md (сесія «AI-керована реклама Facebook»)', version: { increment: 1 } },
      });
    }
  }
  console.log('OK: функцій', await prisma.orgFunction.count({ where: { companyId } }), 'процесів', await prisma.process.count({ where: { companyId } }));
}

main().finally(() => prisma.$disconnect());
