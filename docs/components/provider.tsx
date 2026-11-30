'use client';
import SearchDialog from '@/components/search';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { type ReactNode } from 'react';

export function Provider({ children }: { children: ReactNode }) {
  // Light by default; don't follow the OS. A stored next-themes choice (light/dark) is still honoured.
  return <RootProvider search={{ SearchDialog }} theme={{ defaultTheme: 'light', enableSystem: false }}>{children}</RootProvider>;
}
