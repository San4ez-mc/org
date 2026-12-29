import './globals.css';
import { Golos_Text } from 'next/font/google';
import type { ReactNode } from 'react';
import AppShell from '@/components/AppShell';
import { getCompanies, type Company } from '@/lib/api';
import { currentAccess, displayUser, visibleCompanies } from '@/lib/access';

const ui = Golos_Text({ subsets: ['latin', 'cyrillic'], variable: '--font-ui', display: 'swap' });

export const metadata = {
  title: 'Жива Орг.Платформа',
  description: 'Орг.структура · процеси · посадові інструкції',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Перемикач компаній у шапці — окрема точка витоку від списку на головній:
  // layout тягне дані сам, тож фільтрувати треба і тут.
  let companies: Company[] = [];
  let isSuperadmin = false;
  try {
    const access = await currentAccess();
    isSuperadmin = access?.role === 'superadmin';
    companies = visibleCompanies(access, await getCompanies());
  } catch {
    companies = [];
  }

  return (
    <html lang="uk" className={ui.variable} suppressHydrationWarning>
      <body>
        {/* Обрана людиною тема, до першого малювання. Атрибут data-theme React не чіпає,
            тож вона однакова на всіх сторінках; без вибору завжди темна. */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('org_theme')==='light')document.documentElement.setAttribute('data-theme','light')}catch(e){}" }} />
        <AppShell companies={companies} user={displayUser()} isSuperadmin={isSuperadmin}>{children}</AppShell>
      </body>
    </html>
  );
}
