'use client';
import useSWR from 'swr';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const fetcher = (url: string) => fetch(url, { credentials: 'include' }).then((r) => r.json());

const LABEL_COLORS: Record<string, string> = {
  TWILIGHT_ESSENTIAL: 'bg-green-700',
  TWILIGHT_HELPFUL: 'bg-cyan-700',
  TWILIGHT_INCIDENTAL: 'bg-yellow-700',
  TWILIGHT_IRRELEVANT: 'bg-gray-700',
};

export default function TwilightProof() {
  const { data: summary } = useSWR(`${API}/twilight-utility/summary`, fetcher, { refreshInterval: 60000 });
  const { data: assessments } = useSWR(`${API}/twilight-utility`, fetcher, { refreshInterval: 60000 });

  return (
    <div>
      <h1 className="text-xl font-bold mb-4">Twilight Proof</h1>

      {summary && (
        <div className="grid grid-cols-5 gap-4 mb-6">
          <div className="border border-gray-800 rounded p-4">
            <div className="text-gray-400 text-xs mb-1">Total</div>
            <div className="text-2xl font-bold">{summary.total}</div>
          </div>
          {Object.entries(summary.labelCounts ?? {}).map(([label, count]) => (
            <div key={label} className="border border-gray-800 rounded p-4">
              <div className="text-gray-400 text-xs mb-1">{label.replace('TWILIGHT_', '')}</div>
              <div className={`inline-block px-2 py-0.5 rounded text-xs ${LABEL_COLORS[label] ?? 'bg-gray-700'} mb-1`}>
                {String(count)}
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="text-lg font-semibold mb-3">Assessments</h2>
      {Array.isArray(assessments) && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-gray-400 text-left border-b border-gray-800">
              <th className="pb-2 pr-4">Position</th>
              <th className="pb-2 pr-4">Label</th>
              <th className="pb-2 pr-4">Incremental Value</th>
              <th className="pb-2 pr-4">Actual PnL</th>
              <th className="pb-2">Assessed</th>
            </tr>
          </thead>
          <tbody>
            {assessments.map((a: Record<string, unknown>) => (
              <tr key={a.id as string} className="border-b border-gray-900">
                <td className="py-2 pr-4 font-mono text-xs text-gray-400">{(a.position_instance_id as string).slice(0, 8)}</td>
                <td className="py-2 pr-4">
                  <span className={`px-2 py-0.5 rounded text-xs ${LABEL_COLORS[a.label as string] ?? 'bg-gray-700'}`}>
                    {(a.label as string).replace('TWILIGHT_', '')}
                  </span>
                </td>
                <td className="py-2 pr-4 tabular-nums">${Number(a.twilight_incremental_value_usd).toFixed(4)}</td>
                <td className="py-2 pr-4 tabular-nums">${Number(a.actual_pnl_usd).toFixed(4)}</td>
                <td className="py-2 text-gray-400 text-xs">{new Date(a.assessed_at as string).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
