/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        motorsport: {
          black:    '#07090C',
          charcoal: '#0B0F15',
          dark:     '#11171F',
          panel:    '#0D1117',
          surface:  '#141B24',
          'surface-2': '#1B2430',
          border:   '#1E2834',
          'border-strong': '#2A3745',
          orange:   '#FF7A1A',
          cyan:     '#00D4FF',
          green:    '#00E85A',
          red:      '#FF2044',
          yellow:   '#FFD000',
          purple:   '#B388FF',
          text:     '#E8EEF4',
          muted:    '#9AACBE',
          dim:      '#7689A0',
        },
      },
      fontFamily: {
        telemetry: ['"JetBrains Mono"', '"SF Mono"', 'monospace'],
      },
      boxShadow: {
        'panel-lg': '0 2px 16px rgba(0,0,0,0.8)',
      },
    },
  },
  plugins: [],
}
