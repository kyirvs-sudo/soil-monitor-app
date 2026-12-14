# Rice Soil Monitor: web app (v0.1)

Mobile-first PWA for the ESP32 soil monitor (node-01) and the R1–R12
fertilizer decision support. Vite + React + TypeScript + supabase-js,
Tailwind, Recharts.

## Run

```bash
cd code/webapp
cp .env.example .env      # already filled in if .env exists
npm install
npm run dev               # prints Local and Network URLs
```

Open the **Network** URL (e.g. `http://192.168.1.20:5173`) on your phone, on the
same Wi-Fi. If it doesn't load, allow port 5173 in the PC firewall
(`sudo ufw allow 5173` on Ubuntu).

Log in with the Supabase user that owns node-01.

Install as an app ("Add to Home screen") needs HTTPS, so it works after
deploying (`npm run build` → upload `dist/` to Netlify / Vercel / Cloudflare
Pages), not over plain LAN http.

## Pages

| Tab | What it does |
|---|---|
| Home | latest reading: pH + class, settling / cal flags, moisture % + class, air temp/RH, RSSI, online |
| History | pH and moisture charts: 6 h / 24 h / 7 d raw (averaged), 30 d / 90 d daily |
| Advice | crop inputs (season, sowing date, stage, LCC, water, lab/MOET/RCMAS) + R1–R12 advisories |
| Calibrate | pH 4.00 → 6.86/7.00 wizard using live `ph_sensor`, saves `calibration_log` + queues settings |
| Settings | edit timing, pH cutoffs, cal expiry, moisture dry/wet, sensor toggles |

## How it writes to Supabase

Only when you press a button:
- **Settings / Calibrate** insert a `device_settings` row (`updated_by='app'`,
  `status='pending'`, `settings_version` = highest known + 1). The device picks it
  up on its next settings poll (60 s) and reports applied / stale / invalid.
- **Calibrate** also inserts a `calibration_log` row.
- **Advice → Save** inserts `crop_inputs` (new row each time, keeps history);
  "Save these advisories" inserts `recommendations`.

## Notes / assumptions

- Live updates: polls every 15 s (5 s on Calibrate). Supabase Realtime is
  also subscribed but only fires if `readings` is in the `supabase_realtime`
  publication (`alter publication supabase_realtime add table public.readings;`).
- Rules run in the browser (`src/lib/rules.ts`). R12 blocks R7–R9 when the device
  is offline, pH status isn't OK, pH is settling, calibration is expired/none, or the
  moisture sensor is RAW_SATURATED/NOISY. Items marked **guess** in the UI are not in the rule matrix.
- Only the publishable key is used. Never put the secret key in `.env`.
