'use client';
import useSWR from 'swr';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const fetcher = (url: string) => fetch(url, { credentials: 'include' }).then((r) => r.json());

const STATUS_COLORS: Record<string, string> = {
  detected: 'bg-gray-700',
  materialized: 'bg-blue-700',
  scored: 'bg-cyan-700',
  policy_approved: 'bg-green-700',
  policy_rejected: 'bg-red-700',
  planned: 'bg-purple-700',
  stale: 'bg-yellow-700',
  archived: 'bg-gray-800',
};

export default function OpportunityMonitor() {
  const { data, isLoading } = useSWR(`${API}/opportunities?limit=50`, fetcher, { refreshInterval: 5000 });

  return (
    <div>
      <h1 className="text-xl font-bold mb-4">Opportunity Monitor</h1>
      {isLoading && <div className="text-gray-400">Loading...</div>}
      {data?.items && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-gray-400 text-left border-b border-gray-800">
              <th className="pb-2 pr-4">ID</th>
              <th className="pb-2 pr-4">Category</th>
              <th className="pb-2 pr-4">Status</th>
              <th className="pb-2 pr-4">Relevance</th>
              <th className="pb-2 pr-4">Executability</th>
              <th className="pb-2 pr-4">Decision</th>
              <th className="pb-2">Age</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((opp: Record<string, unknown>) => {
              const score = opp.ai_score_snapshot as Record<string, unknown> | null;
              const policy = opp.policy_result as Record<string, unknown> | null;
              const ageMs = Date.now() - new Date(opp.signal_captured_at as string).getTime();
              const ageS = Math.floor(ageMs / 1000);
              const colorClass = STATUS_COLORS[opp.status as string] ?? 'bg-gray-700';

              return (
                <tr key={opp.id as string} className="border-b border-gray-900">
                  <td className="py-2 pr-4 font-mono text-xs text-gray-400">{(opp.id as string).slice(0, 8)}</td>
                  <td className="py-2 pr-4">{(opp.strategy_family as Record<string, unknown>)?.category as string}</td>
                  <td className="py-2 pr-4">
                    <span className={`px-2 py-0.5 rounded text-xs ${colorClass}`}>{opp.status as string}</span>
                  </td>
                  <td className="py-2 pr-4 tabular-nums">{score ? Number(score.twilight_relevance).toFixed(2) : '—'}</td>
                  <td className="py-2 pr-4 tabular-nums">{score ? Number(score.executability).toFixed(2) : '—'}</td>
                  <td className="py-2 pr-4">
                    {policy && (
                      <span className={`px-2 py-0.5 rounded text-xs ${policy.decision === 'approved' ? 'bg-green-800' : 'bg-red-800'}`}>
                        {policy.decision as string}
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-gray-400">{ageS}s</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
