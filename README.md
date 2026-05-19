# SERM Field MVP

MVP backend for task shifts, worker reports, and moderation workflow.

## Features

- Create and list shifts with geo points.
- Submit report with two photos and anti-fraud checks:
  - photo hash duplicate detection
  - minimal 30-second interval for the same point
- Moderate reports: approve/reject and adjust units.
- Dashboard metrics.
- CSV export for payout processing.

## Quick start

```bash
npm install
npm run dev
```

Server starts on `http://localhost:4000`.

- `http://localhost:4000` - admin dashboard UI
- `http://localhost:4000/health` - health endpoint

## Main endpoints

- `GET /health`
- `GET /` (admin web panel)
- `GET /api/shifts`
- `POST /api/shifts`
- `POST /api/reports`
- `GET /api/reports?status=pending`
- `PATCH /api/reports/:reportId/moderate`
- `GET /api/dashboard`
- `GET /api/export.csv`

## Example: create shift

```bash
curl -X POST http://localhost:4000/api/shifts \
  -H "Content-Type: application/json" \
  -d '{
    "title":"Раздача буклетов, Тверская",
    "taskType":"leaflet_distribution",
    "payModel":"per_unit",
    "payValue":3,
    "maxWorkers":10,
    "plannedUnits":1000,
    "zoneLabel":"Тверская-Пушкинская",
    "dateISO":"2026-05-16T09:00:00.000Z",
    "points":[
      {"address":"Тверская 10 подъезд 1","lat":55.7644,"lng":37.6059,"plannedUnits":100},
      {"address":"Тверская 10 подъезд 2","lat":55.7645,"lng":37.6060,"plannedUnits":120}
    ]
  }'
```

## Mobile app (iOS & Android)

Приложение исполнителя: `apps/worker-mobile` (Expo). Инструкции для платформ: `apps/ios/README.md`, `apps/android/README.md`.

```bash
cd apps/worker-mobile && npm install && npm start
```

## Notes for production

- Replace in-memory store with PostgreSQL + PostGIS.
- Move duplicate checks and geovalidation into background queues (Redis).
- Add JWT auth, role guards, and audit logs.
- Store photos in S3-compatible object storage.
