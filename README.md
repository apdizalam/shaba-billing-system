<div align="center">

# Shaba Billing System

**Water billing for a local water utility: customers, meter readings, bills and payments in one place.**

![Expo](https://img.shields.io/badge/React_Native-Expo-000020?style=flat-square&logo=expo&logoColor=white)
![Vite](https://img.shields.io/badge/React-Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?style=flat-square&logo=mongodb&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=flat-square&logo=tailwindcss&logoColor=white)

</div>

---

## Contents

1. [Overview](#overview)
2. [Screenshots](#screenshots)
3. [Features](#features)
4. [Architecture](#architecture)
5. [Tech stack](#tech-stack)
6. [Repository layout](#repository-layout)
7. [Getting started](#getting-started)
8. [Environment variables](#environment-variables)
9. [Scripts and tests](#scripts-and-tests)
10. [Deployment](#deployment)
11. [Security](#security)
12. [Status and limitations](#status-and-limitations)
13. [Repository history](#repository-history)
14. [Author](#author)

## Overview

Shaba Billing System replaces paper bills and spreadsheets for a water utility. Staff record meter readings and create bills in a web dashboard; customers see their balance, bills and payment history in a mobile app.

This monorepo contains three projects:

- a **customer mobile app** (Expo / React Native),
- an **administration dashboard** (React / Vite) for administrators and managers, and
- the **REST API** (Node.js / Express / MongoDB) used by both apps.

## Screenshots

> Captured from the running apps with test data.

<table>
  <tr>
    <td align="center" width="22%">
      <img src="docs/screenshots/customer-home.jpeg" alt="Customer home screen with balance due and shortcuts" width="190" /><br />
      <sub><b>Customer home:</b> balance due, supply number, next bill date and shortcuts to bills, payment history and profile.</sub>
    </td>
    <td align="center" width="22%">
      <img src="docs/screenshots/customer-bills.jpeg" alt="Customer unpaid bills screen" width="190" /><br />
      <sub><b>My unpaid bills:</b> total due, meter readings, units used and due date for each bill.</sub>
    </td>
    <td align="center" width="28%">
      <img src="docs/screenshots/admin-dashboard.png" alt="Administration dashboard with totals, quick actions and recent bills" /><br />
      <sub><b>Admin dashboard:</b> customers, paid and overdue bills, revenue collected, quick actions and recent bills.</sub>
    </td>
    <td align="center" width="28%">
      <img src="docs/screenshots/admin-reports.png" alt="Administration reports with revenue, consumption and collection rate" /><br />
      <sub><b>Reports:</b> revenue, water consumption (m³), bill status and collection rate, with CSV export and print.</sub>
    </td>
  </tr>
</table>

## Features

**Customer mobile app** (`frontend/`)

- Sign in with the username and password created by the utility.
- Home screen with the balance due, supply (meter) number and next bill date.
- Unpaid bills with meter readings and due dates, and payment history.
- Profile: update contact details, photo and password.

**Administration dashboard** (`admin-dashboard/`)

- Dashboard with total customers, paid and overdue bills, revenue and recent bills.
- Customers: create, edit, delete and export to CSV.
- Meters: record readings (units are calculated from the previous reading) and export them to CSV.
- Billing: create bills with sequential invoice numbers, edit, delete and filter them by status.
- Reports: revenue, consumption, bill status and collection rate; export to CSV or print.
- Manager accounts (administrators only).
- Parts of the interface are in Somali.

**API** (`backend/`)

- REST API under `/api` for authentication, customers, managers, meters, bills, payments, dashboard statistics and recent transactions.
- Three roles: administrator, manager (staff) and customer.

## Architecture

```mermaid
flowchart LR
    Customer["Water customer"] --> Mobile["Customer mobile app<br/>Expo / React Native"]
    Staff["Administrator or manager"] --> Web["Admin dashboard<br/>React / Vite"]
    Mobile -->|"HTTPS + JWT"| API["Express REST API<br/>backend/src/server.js"]
    Web -->|"HTTPS + JWT"| API
    API --> DB[("MongoDB<br/>customers · managers · meters · bills · payments")]
```

1. A customer signs in through the mobile app, or a staff member through the dashboard.
2. The API checks the password (bcrypt) and returns a signed JWT that carries the user's role.
3. Each app sends the token with every request. The API checks the role and, for customers, returns only their own data.
4. The API reads and writes MongoDB and answers with JSON.

## Tech stack

| Part             | Technologies                                                           |
| ---------------- | ---------------------------------------------------------------------- |
| Mobile app       | React Native, Expo, React Navigation, AsyncStorage, Axios, NativeWind  |
| Admin dashboard  | React, Vite, React Router, Tailwind CSS, Axios, lucide-react           |
| API              | Node.js, Express, Mongoose, bcrypt, JSON Web Tokens                    |
| Database         | MongoDB (local or MongoDB Atlas)                                       |
| Tests            | `node:test`, supertest and mongodb-memory-server (API)                 |
| Deployment files | Render (`backend/render.yaml`), Vercel (`admin-dashboard/vercel.json`) |

## Repository layout

```text
shaba-billing-system/
├── frontend/            # customer mobile app (Expo / React Native)
├── admin-dashboard/     # administration dashboard (React / Vite)
├── backend/
│   ├── src/server.js    # the API that runs (npm start)
│   ├── src/security.js  # JWT sessions, role checks, password hashing
│   ├── scripts/         # create-admin, migrate-passwords
│   └── test/            # API tests
└── docs/screenshots/    # images used in this README
```

Each project has its own `package.json`. Install and run each one from its own folder.

## Getting started

**Requirements:** Node.js 20.19 or newer, npm, MongoDB (local or Atlas), and Expo Go or an emulator for the mobile app.

**1. API**

```bash
cd backend
npm install
cp .env.example .env        # fill in MONGO_URI, JWT_SECRET, ADMIN_USERNAME, ADMIN_PASSWORD
npm run create-admin        # creates the first administrator from .env
npm run dev                 # http://localhost:5000
```

**2. Admin dashboard**

```bash
cd admin-dashboard
npm install
echo "VITE_API_BASE=/api" > .env.local   # use the local API through the Vite proxy
npm run dev                              # http://localhost:5173
```

**3. Customer mobile app**

```bash
cd frontend
npm install
EXPO_PUBLIC_API_BASE=http://<your computer's LAN IP>:5000/api npm start
```

On the Android emulator use `http://10.0.2.2:5000/api`. A phone must be on the same network as the computer.

## Environment variables

`backend/.env` is git-ignored. Copy [`backend/.env.example`](backend/.env.example) and fill in your own values.

| Variable                           | Purpose                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `MONGO_URI`                        | MongoDB connection string                                                                   |
| `PORT`                             | API port (default `5000`)                                                                   |
| `JWT_SECRET`                       | **Required.** Random secret of at least 32 characters; the API will not start without it    |
| `CORS_ORIGINS`                     | Optional comma-separated list of allowed browser origins                                    |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Used by `npm run create-admin` to create the first administrator                            |
| `VITE_API_BASE` (dashboard)        | API base URL for the dashboard                                                              |
| `EXPO_PUBLIC_API_BASE` (mobile)    | API base URL for the mobile app                                                             |

## Scripts and tests

| Folder            | Command                                           | What it does                                                        |
| ----------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| `backend`         | `npm run dev` / `npm start`                       | Start the API, with or without auto-reload                          |
| `backend`         | `npm run create-admin`                            | Create the first administrator from `.env`                          |
| `backend`         | `npm run migrate:passwords`                       | One-off: hash old plaintext passwords and remove plaintext copies   |
| `backend`         | `npm test`                                        | API tests against an in-memory MongoDB                              |
| `admin-dashboard` | `npm run dev` / `npm run build` / `npm run lint`  | Dev server, production build, lint                                  |
| `frontend`        | `npm start`                                       | Expo dev server for the mobile app                                  |

## Deployment

- **API:** `backend/render.yaml` defines a Render web service with `backend/` as its root. Set `MONGO_URI`, `JWT_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` (and optionally `CORS_ORIGINS`) as secret environment variables. The pre-deploy step runs `npm run create-admin`.
- **Dashboard:** deploy `admin-dashboard/` to Vercel; `admin-dashboard/vercel.json` forwards `/api` to the API host.
- **Mobile app:** build with Expo. A manual GitHub Actions workflow builds an Android APK.

## Security

- Passwords are stored only as bcrypt hashes and are never returned by the API.
- Sessions use signed JWTs (12 hours) with role checks on every data route; customers can only read and change their own records.
- There are no built-in accounts: the first administrator is created from your own `.env` values.
- Repeated failed sign-ins from one IP are blocked for 15 minutes.
- `.env` files are git-ignored; never commit credentials. If a credential is ever exposed, rotate it: deleting it in a later commit does not make it safe.

## Status and limitations

- **Online payments are not connected.** The payment endpoint records a payment and marks the bill paid, but no payment provider confirms it yet, so payments are manual records.
- Sessions are kept in the browser's `localStorage` (dashboard) and AsyncStorage (mobile app).
- `backend/src/app.js` and its controllers are an older, unused version of the API; `backend/src/server.js` is the one that runs.
- Automated tests cover authentication, access control and password storage in the API; the dashboard and the mobile app have no automated tests yet.

## Repository history

The original project histories are kept in this repository under their directories. The commits were rewritten to move each project into a subdirectory, so commit hashes differ from the source repositories; messages, authors and dates are unchanged.

## Author

**Abdisalam Mohamed** · [GitHub](https://github.com/apdizalam)
