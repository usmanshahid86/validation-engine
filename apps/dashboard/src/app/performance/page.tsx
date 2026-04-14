'use client';
import useSWR from 'swr';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const fetcher = (url: string) => fetch(url, { credentials: 'include' }).then((r) => r.json());

export default function Performance() {
  const { data: summary } = useSWR(`${API}/performance/summary`, fetcher, { refreshInterval: 30000 });
  const { data: pnl } = useSWR(`${API}/performance/pnl`, fetcher, { refreshInterval: 30000 });

  return (
    <div>
      <h1 className="text-xl font-bold mb-4">Performance</h1>
      {summary && (
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="border border-gray-800 rounded p-4">
            <div className="text-gray-400 text-xs mb-1">Total Positions</div>
            <div className="text-2xl font-bold">{summary.totalPositions}</div>
          </div>
          <div className="border border-gray-800 rounded p-4">
            <div className="text-gray-400 text-xs mb-1">Closed</div>
            <div className="text-2xl font-bold">{summary.closedPositions}</div>
          </div>
          <div className="border border-gray-800 rounded p-4">
            <div className="text-gray-400 text-xs mb-1">Active</div>
            <div className="text-2xl font-bold">{summary.totalPositions - summary.closedPositions}</div>
          </div>
        </div>
      )}
      <h2 className="text-lg font-semibold mb-3">Recent PnL Entries</h2>
      {Array.isArray(pnl) && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-gray-400 text-left border-b border-gray-800">
              <th className="pb-2 pr-4">Type</th>
              <th className="pb-2 pr-4">Amount USD</th>
              <th className="pb-2">Accrued At</th>
            </tr>
          </thead>
          <tbody>
            {pnl.slice(0, 20).map((e: Record<string, unknown>) => (
              <tr key={e.id as string} className="border-b border-gray-900">
                <td className="py-2 pr-4">{e.entry_type as string}</td>
                <td className="py-2 pr-4 tabular-nums">${Number(e.amount_usd).toFixed(4)}</td>
                <td className="py-2 text-gray-400 text-xs">{new Date(e.accrued_at as string).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
