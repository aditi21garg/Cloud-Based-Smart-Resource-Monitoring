# CloudPulse — Cloud-Based Smart Resource Monitoring & Management System (Frontend)

Responsive **HTML, CSS, and JavaScript** monitoring dashboard built for **Group No. 104** (B.Tech. CSE Session 2026–27, GLA University, Mathura).

## Features
- **Overview Dashboard**: Live KPI summary cards (EC2 instances, Fleet CPU %, Network In/Out MB/s, Active Alerts, Est. Monthly Cost), interactive HTML5 Canvas charts with warning/critical threshold lines and hover tooltips, resource snapshot table, and alert feed.
- **EC2 Instance Inventory & Inspector**: Search, filter by AWS region/status, inspect individual CloudWatch metric trends in a slide-over drawer, toggle simulated instance power (`Start`/`Stop`), inject load spikes for live demos, and register new EC2 resources.
- **Alerts & Configurable Thresholds**: Customize CPU, Network, and Memory warning/critical thresholds and breach counts; acknowledge/resolve alerts; export alert history as CSV.
- **Capacity & Cost Summary**: Projected monthly/annual AWS EC2 cost breakdown chart and automated right-sizing / scale-up recommendations.
- **Spring Boot REST API Integration**: Configurable API Base URL (`http://localhost:8080/api`) with automatic fallback to the built-in CloudWatch simulation engine when running offline or standalone.

## Running the Frontend
No build step or Node.js installation is required:
1. Open `index.html` directly in any modern browser, **or**
2. Serve locally (e.g., VS Code **Live Server** or `python -m http.server 5500`), **or**
3. Copy the files into your Java Spring Boot project under `src/main/resources/static/`.

## Expected Spring Boot REST API Contract
When **Data Source Mode** is set to **Live Spring Boot REST API**, the frontend polls and submits to:
- `GET /api/health` — Backend health check
- `GET /api/resources` — List monitored EC2 resources and current metrics
- `POST /api/resources` — Register a new EC2 instance
- `GET /api/alerts` — Fetch threshold breach alert history
- `PATCH /api/alerts/{id}` — Update alert state (`ACKNOWLEDGED` / `RESOLVED`)
- `PUT /api/thresholds` — Persist user threshold configuration in MySQL

## Project Structure
```
cloud-resource-monitor-frontend/
├── index.html          # Application shell, views, inspector drawer & modal
├── css/
│   └── styles.css      # Responsive dark/light theme design system
├── js/
│   ├── api.js          # Spring Boot REST client & localStorage persistence
│   ├── simulator.js    # AWS EC2 & CloudWatch telemetry simulation engine
│   ├── charts.js       # Dependency-free HTML5 Canvas interactive charts
│   └── app.js          # State management, routing, DOM rendering & events
└── README.md
```
