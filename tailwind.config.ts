import type { Config } from "tailwindcss";
export default {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        accent: { DEFAULT: "#0e7c66", dark: "#0a5c4b", soft: "#e3f4ef" },
        ok: "#16a34a", warn: "#d97706", bad: "#dc2626",
      },
      fontFamily: { sans: ["var(--font-ar)", "IBM Plex Sans Arabic", "Noto Sans Arabic", "system-ui", "sans-serif"] },
      keyframes: { pulseRing: { "0%": { boxShadow: "0 0 0 0 rgba(217,119,6,.55)" }, "100%": { boxShadow: "0 0 0 12px rgba(217,119,6,0)" } } },
      animation: { pulseRing: "pulseRing 1.6s ease-out infinite" },
    },
  },
  plugins: [],
} satisfies Config;
