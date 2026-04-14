/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Runtime mode colors
        mode: {
          shadow: '#6366f1',       // indigo
          simulation: '#8b5cf6',   // violet
          paper: '#0ea5e9',        // sky
          live_safe: '#22c55e',    // green
          live_normal: '#f59e0b',  // amber
          live_degraded: '#ef4444', // red
          paused: '#6b7280',       // gray
        },
      },
    },
  },
  plugins: [],
};
