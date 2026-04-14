'use client';
import useSWR from 'swr';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

const fetcher = (url: string) => fetch(url, { credentials: 'include' }).then((r) => r.json());

const MODE_COLORS: Record<string, string> = {
  simulation: 'bg-blue-600',
  paper_execution: 'bg-cyan-600',
  shadow: 'bg-indigo-600',
  live_safe_mode: 'bg-yellow-600',
  live_normal_mode: 'bg-green-600',
  live_degraded_mode: 'bg-orange-600',
  paused: 'bg-red-600',
};

export function ModeIndicator() {
  const { data } = useSWR(`${API}/operator/mode`, fetcher, { refreshInterval: 5000 });

  const mode = data?.mode ?? data?.current ?? 'unknown';
  const colorClass = MODE_COLORS[mode] ?? 'bg-gray-600';

  return (
    <span className={`px-3 py-1 rounded text-xs font-semibold uppercase text-white ${colorClass}`}>
      {mode.replace(/_/g, ' ')}
    </span>
  );
}
