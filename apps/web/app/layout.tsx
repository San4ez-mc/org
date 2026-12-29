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
    <html lang="uk" className={`dark ${ui.variable}`} suppressHydrationWarning>
      <body>
        {/* Тема застосовується до першого малювання, щоб не блимало. */}
        <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('org_theme')||(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.classList.toggle('dark',t==='dark')}catch(e){}" }} />
        <AppShell companies={companies} user={displayUser()} isSuperadmin={isSuperadmin}>{children}</AppShell>
      </body>
    </html>
  );
}
