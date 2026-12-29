/** FINEKO: процес «Від продукту до запуску реклами» за словами Олександра, правила для виконавців. Повторний запуск безпечний. */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';
const PROCESS = 'Від продукту до запуску реклами';
const DRAFT = 'Чернетка: зібрано сесією з чинних правил, Олександр ще не затвердив.';

const JOURNAL = `ПЕРЕД КОЖНОЮ НОВОЮ ЗВʼЯЗКОЮ спершу повністю прочитати журнал гіпотез (ads.fineko.space, «Історія»): що робили й пробували, на які бюджети запускали, скільки часу.
На основі цього вирішити: чи створювати нову звʼязку, чи краще додати бюджету попереднім. Якщо створювати, то що саме, з огляду на те, що раніше спрацювало і що ні.`;

const RULES: Record<string, string> = {
  'Правила створення креативів': `${DRAFT}

Хто створює: контент-платформа через наші воронки (ads-creative-image, ads-render-image, ads-creative-video) або напряму сесія. Замовляє й перевіряє маркетолог-стратег.
Перед замовленням прочитати побажання проєкту й продукту в ads.fineko.space, «Креативи» (rules:project, rules:<код продукту>).

Кожен креатив перед показом власнику:
1. Зрозуміло, до кого звернення (названо словами або впізнавану сцену), без особистих ознак людини.
2. Є біль або чітка вигода.
3. Пояснено, навіщо клікати і що людина отримає.
4. Одна думка: один адресат, один біль, один крок.
5. Нічого, що псується: без «сьогодні», дат і «лишилось 2 місця».
6. Кожна цифра має джерело й галузь.
7. Відповідає правилам реклами Meta: без обіцянок результату й назв клієнтів.
8. Перший екран сторінки говорить про те саме.
9. Читається за 2 секунди на телефоні; формат 4:5 (для рілсів 9:16).
10. Тест «про що це?»: картинка й заголовок описуються одним реченням.
11. Не обіцяти того, чого ще нема.
12. Ціни продукту в креативі не вказувати.

Відео: 0–2 с гачок, 2–8 с біль, 8–18 с що робимо й що отримає людина, останні 3–4 с один крок; 15–30 с, субтитри.
На кожен аватар два набори: для холодної й теплої аудиторії.
Готовий файл беремо лише з контент-платформи; правки там само, не в кабінеті.`,
  'Правила лендінгів': `${DRAFT}

Повна інструкція розробника лендінгів: https://claude.ai/artifact/8LuLUZeMGHAH9bSrJjPYmi
Хто робить: розробник лендінгів. Перевіряє маркетолог-стратег.

Перед викладенням:
1. Один лендінг = один аватар, названий на першому екрані; мітка av показує саме його версію.
2. За 5 секунд зрозуміло: біль → рішення → результат; обіцянка з оголошення слово в слово; одна головна кнопка.
3. Прості слова, не лякаємо читача, без вигаданих відгуків, цифр і можливостей.
4. Ціна: лише підтверджена Олександром; продукт дорожчий за 150 $ — ціну не пишемо.
5. Заявка з мітками доходить у leads.fineko.space, сповіщення в Telegram приходить; шлях у бота пройдено вручну.
6. Піксель і подія Lead перевірені.
7. Телефон 360–414 px без горизонтальної прокрутки; Lighthouse mobile від 85, LCP до 2,5 с.
8. Інтерфейс за «UX-правилами FINEKO».`,
  'Правила воронок': `${DRAFT}

Хто робить: інженер воронок і ботів (сесія flows). Перевіряє маркетолог-стратег.

Для продажу:
1. Перше повідомлення відповідає обіцянці оголошення й лендінгу та аватару.
2. Привітання, далі одна зрозуміла дія на кожному кроці; воронка веде до конкретного результату (заявка, запис, оплата).
3. Є план, якщо людина не готова: щось корисне й мʼякий наступний крок.
4. Бот обіцяє лише те, що вміє.
5. Мітки реклами зберігаються; події Lead і Purchase надходять.

Технічне: уся логіка в нодах; ключі лише у збережених конекторах; заповнені опис і ціль; помилки перехоплені й логуються; пройдений тест-прогін без помилок.`,
};

async function main() {
  const posts = await prisma.orgUnit.findMany({ where: { companyId, type: 'POST' } });
  const post = (start: string) => {
    const p = posts.find((x) => x.name.startsWith(start));
    if (!p) throw new Error(`Немає посади: ${start}`);
    return p;
  };
  const strategist = post('Маркетолог-стратег'), ceo = post('Генеральний директор'), creative = post('Креативник'),
    landing = post('Розробник лендінгів'), funnel = post('Інженер воронок'), targetologist = post('Таргетолог'), analyst = post('Аналітик реклами');

  // Виконавці, яких назвав власник: таргетолог — сесія реклами; креативи — контент-воронки.
  for (const [unit, sessionName] of [[targetologist, 'AI-керована реклама Facebook'], [creative, 'Контент платформа']] as const) {
    const member = await prisma.member.findFirstOrThrow({ where: { companyId, sessionName } });
    const has = await prisma.memberPost.findFirst({ where: { postUnitId: unit.id, removedAt: null } });
    if (!has) await prisma.memberPost.create({ data: { memberId: member.id, postUnitId: unit.id } });
  }

  const ids: Record<string, string> = {};
  for (const [title, body] of Object.entries(RULES)) {
    const owner = title === 'Правила лендінгів' ? landing : title === 'Правила воронок' ? funnel : creative;
    const found = await prisma.instruction.findFirst({ where: { companyId, title } });
    ids[title] = (found ?? (await prisma.instruction.create({ data: { companyId, title, body, postUnitId: owner.id, accessPostIds: [owner.id, strategist.id], status: 'DRAFT', source: 'чинні правила сесій, 29.12.2026' } }))).id;
  }

  // Правило про журнал гіпотез — в інструкцію стратега і в стратегію маркетингу.
  const targets = await prisma.instruction.findMany({ where: { companyId, OR: [{ title: 'Інструкція: Маркетолог-стратег' }, { title: { startsWith: 'Стратегія маркетингу' } }] } });
  for (const i of targets) if (!i.body?.includes('журнал гіпотез (ads.fineko.space')) await prisma.instruction.update({ where: { id: i.id }, data: { body: `${JOURNAL}\n\n${i.body ?? ''}`, version: { increment: 1 } } });

  const general = await prisma.instruction.findMany({ where: { companyId, title: { startsWith: 'Стратегія маркетингу' } }, select: { id: true } });
  const own = async (unitId: string) => (await prisma.instruction.findMany({ where: { companyId, postUnitId: unitId, title: { startsWith: 'Інструкція' } }, select: { id: true } })).map((i) => i.id);
  const step = async (p: { id: string; name: string }, action: string, result: string, rules: string[] = []) => ({
    postUnitId: p.id, postTitle: p.name, action, result, instructionIds: [...rules.map((r) => ids[r]), ...(await own(p.id))],
  });
  const all = Object.keys(RULES);
  const steps = [
    await step(strategist, 'Прочитати весь журнал гіпотез і вирішити: нова звʼязка чи більше бюджету попереднім', 'Рішення з поясненням: що пробували, за які гроші, скільки часу'),
    await step(strategist, 'Внести новий продукт в Ads і заповнити все: сильні сторони, переваги перед конкурентами та інше', 'Картка продукту в Ads заповнена повністю'),
    await step(strategist, 'Запропонувати варіанти аватарів', 'Список аватарів на затвердження'),
    await step(ceo, 'Затвердити аватарів', 'Затверджені аватари'),
    await step(strategist, 'Передати завдання виконавцям під кожного аватара', 'Кожен виконавець має завдання й правила'),
    await step(creative, 'Зробити креативи: через контент-воронки або напряму сесією', 'Креативи під аватара', ['Правила створення креативів']),
    await step(landing, 'Зробити лендінг під аватара (якщо потрібен)', 'Лендінг під аватара', ['Правила лендінгів']),
    await step(funnel, 'Зробити воронку під аватара (якщо потрібна)', 'Воронка під аватара', ['Правила воронок']),
    await step(strategist, 'Перевірити й протестувати креативи, лендінг і воронку за правилами', 'Звʼязка пройшла перевірку або повернута з зауваженнями', all),
    await step(strategist, 'Відібрати звʼязки: найбільше продажів за найменший бюджет', 'Звʼязки до запуску'),
    await step(targetologist, 'Перевірити піксель і всі події. Немає пікселя: нічого не запускаємо', 'Піксель і події працюють'),
    await step(targetologist, 'Запустити рекламу після «так» Олександра', 'Реклама запущена'),
    await step(analyst, 'Раз на 3 години перевіряти ціну ліда і продажу', 'Цифри й рішення в журналі гіпотез'),
  ];
  const process_ = await prisma.process.findFirstOrThrow({ where: { companyId, name: PROCESS } });
  await prisma.process.update({ where: { id: process_.id }, data: { steps, graph: {}, ...(!process_.instructionIds.length && { instructionIds: general.map((i) => i.id) }) } });
  await prisma.changeLog.create({ data: { companyId, entity: 'process', action: 'update', summary: `Переписано процес «${PROCESS}», додано правила креативів, лендінгів і воронок`, author: 'сесія орг.платформа' } });
  console.log('OK: кроків', steps.length, '| правило про журнал у', targets.length, 'інструкціях');
}

main().finally(() => prisma.$disconnect());
