'use client';
import useSWR from 'swr';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const fetcher = (url: string) => fetch(url, { credentials: 'include' }).then((r) => r.json());

const HEDGE_STATUS_COLORS: Record<string, string> = {
  hedged: 'bg-green-700',
  partially_hedged: 'bg-yellow-700',
  opening: 'bg-blue-700',
  emergency_neutralized: 'bg-red-700',
};

export default function ActivePositions() {
  const { data, isLoading } = useSWR(`${API}/positions`, fetcher, { refreshInterval: 5000 });

  return (
    <div>
      <h1 className="text-xl font-bold mb-4">Active Positions</h1>
      {isLoading && <div className="text-gray-400">Loading...</div>}
      {Array.isArray(data) && data.length === 0 && (
        <div className="text-gray-400">No active positions</div>
      )}
      {Array.isArray(data) && (
        <div className="grid gap-4">
          {data.map((pos: Record<string, unknown>) => {
            const colorClass = HEDGE_STATUS_COLORS[pos.status as string] ?? 'bg-gray-700';
            return (
              <div key={pos.id as string} className="border border-gray-800 rounded p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-mono text-sm text-gray-400">{(pos.id as string).slice(0, 12)}</span>
                  <span className={`px-2 py-0.5 rounded text-xs ${colorClass}`}>{pos.status as string}</span>
                </div>
                <div className="grid grid-cols-4 gap-4 text-sm">
                  <div>
                    <div className="text-gray-400 text-xs">Category</div>
                    <div>{pos.category as string}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 text-xs">Notional</div>
                    <div>${Number(pos.total_notional_usd).toFixed(0)}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 text-xs">Net Delta</div>
                    <div>${Number(pos.net_delta_usd).toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 text-xs">ZkOS Account</div>
                    <div>{pos.zkos_account_index !== null ? `#${pos.zkos_account_index}` : '—'}</div>
                  </div>
                </div>
                {pos.status !== 'emergency_neutralized' && (
                  <button
                    className="mt-3 px-3 py-1 bg-red-800 hover:bg-red-700 rounded text-xs text-white"
                    onClick={async () => {
                      await fetch(`${API}/positions/${pos.id}/emergency-exit`, {
                        method: 'POST',
                        credentials: 'include',
                      });
                    }}
                  >
                    Emergency Exit
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
