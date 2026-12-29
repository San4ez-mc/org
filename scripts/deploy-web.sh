#!/usr/bin/env bash
# Викладення веб-пульта без 500: збираємо в окрему теку, поки працює стара збірка,
# і лише тоді міняємо теки місцями. Запуск на сервері з кореня репозиторію після git pull.
set -euo pipefail
cd "$(dirname "$0")/../apps/web"
rm -rf .next-new .next-old
NEXT_DIST_DIR=.next-new npx next build > /tmp/orgweb.log 2>&1 || { tail -30 /tmp/orgweb.log; git checkout -q -- tsconfig.json next-env.d.ts 2>/dev/null || true; exit 1; }
# next дописує нову теку в tsconfig: повертаємо, щоб наступний git pull не спіткнувся.
git checkout -q -- tsconfig.json next-env.d.ts 2>/dev/null || true
# Відкриті вкладки ще просять старі файли: лишаємо їх поруч із новими.
[ -d .next/static ] && cp -rn .next/static/. .next-new/static/
[ -d .next ] && mv .next .next-old
mv .next-new .next
pm2 restart org-web > /dev/null
rm -rf .next-old
echo WEB_OK
