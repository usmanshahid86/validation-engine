import Link from 'next/link';

export default function Home() {
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">Twilight Validation Engine</h1>
      <div className="grid grid-cols-2 gap-4">
        {[
          { href: '/opportunity-monitor', label: 'Opportunity Monitor', desc: 'Live pipeline with AI scores and policy decisions' },
          { href: '/active-positions', label: 'Active Positions', desc: 'Open positions with hedge status and PnL' },
          { href: '/performance', label: 'Performance', desc: 'Cumulative PnL and funding rate comparison' },
          { href: '/twilight-proof', label: 'Twilight Proof', desc: 'Utility labels and incremental value' },
        ].map((item) => (
          <Link key={item.href} href={item.href} className="block p-4 border border-gray-800 rounded hover:border-gray-600 transition-colors">
            <div className="font-semibold text-white mb-1">{item.label}</div>
            <div className="text-sm text-gray-400">{item.desc}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
