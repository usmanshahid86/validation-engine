import type { Metadata } from 'next';
import './globals.css';
import { ModeIndicator } from '../components/ModeIndicator';

export const metadata: Metadata = {
  title: 'Twilight Validation Engine',
  description: 'Operator dashboard for the Twilight Validation Engine',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-gray-950 text-gray-100 min-h-screen">
        <nav className="border-b border-gray-800 px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <span className="font-bold text-white">TVE</span>
            <a href="/opportunity-monitor" className="text-sm text-gray-400 hover:text-white">Opportunities</a>
            <a href="/active-positions" className="text-sm text-gray-400 hover:text-white">Positions</a>
            <a href="/performance" className="text-sm text-gray-400 hover:text-white">Performance</a>
            <a href="/twilight-proof" className="text-sm text-gray-400 hover:text-white">Twilight Proof</a>
          </div>
          <ModeIndicator />
        </nav>
        <main className="p-6">{children}</main>
      </body>
    </html>
  );
}
