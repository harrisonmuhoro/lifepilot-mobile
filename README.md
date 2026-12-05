# LifePilot Mobile

**Your Personal Daily Operating System**

LifePilot is an Android-first personal productivity and finance application built with React Native, Expo, and TypeScript. It brings task planning and personal money management into one mobile workspace, with local persistence designed to support reliable use and future synchronization.

> **Development status:** The mobile foundation, local task planner, and core finance workflows are implemented. The synchronization engine and analytics experience are still under development. This repository is an active project, not a production-ready release.

## What’s in the app

### Implemented

- **Task planner:** Create and edit tasks, browse Today, Upcoming, All Tasks, and Completed views, complete or reopen tasks, and delete tasks.
- **Task scheduling:** Date and due-time support, with Nairobi-date-aware task grouping and scheduled reminder reconciliation.
- **Finance tracking:** Record and manage income and expenses, view transaction history, and review monthly income, expenses, and net cash flow.
- **Expense breakdowns:** Review spending by category for a selected month.
- **Budget envelopes:** Create, edit, and remove monthly category budgets.
- **Savings targets:** Create and manage savings targets, including active, completed, and archived views.
- **Currency support:** Store monetary values as integer minor units, preserve transaction currency, and display clearly labeled KES estimates using cached exchange-rate data.
- **Local persistence:** SQLite database with WAL, foreign-key enforcement, and sequential transactional migrations.
- **App foundation:** Expo Router navigation, reusable UI components, light/dark/system theming, form validation, and secure credential storage.
- **Developer checks:** Jest tests and GitHub Actions CI for type checking, linting, formatting, and tests.

### In progress / not yet complete

- **Backend synchronization:** A local outbox and sync metadata provide groundwork. The complete background sync worker, push/pull protocol, and conflict-resolution implementation are not yet complete.
- **Insights:** The Insights screen exists, but it is currently a placeholder and should not be treated as a finished analytics feature.
- **Production backend readiness:** API client and authentication infrastructure exist; verify backend availability and integration status before treating remote account flows as production-ready.

## Technology stack

| Area                 | Technology                                    |
| -------------------- | --------------------------------------------- |
| Mobile               | React Native, Expo SDK 58                     |
| Language             | TypeScript                                    |
| Navigation           | Expo Router                                   |
| Local database       | Expo SQLite                                   |
| Client state         | Zustand                                       |
| Server cache         | TanStack Query                                |
| HTTP                 | Axios                                         |
| Validation and forms | Zod, React Hook Form                          |
| Secure storage       | Expo SecureStore                              |
| Icons                | Lucide React Native                           |
| Testing              | Jest, Expo Jest, React Native Testing Library |
| CI                   | GitHub Actions                                |
| Planned server       | Laravel REST API                              |

## Architecture notes

LifePilot separates presentation, application state, persistence, API access, and secure storage.

- **SQLite is the local persistence layer.** Database changes are introduced through numbered migrations. Historical migrations should remain immutable; add a new migration for schema changes.
- **Money uses integer minor units.** For example, KES 1,250.50 is stored as 125050, avoiding floating-point arithmetic for persisted amounts.
- **Currency is explicit.** Transaction currency is preserved and unknown currency values are not silently assumed to be KES.
- **The sync outbox is groundwork, not a complete sync engine.** Do not assume queued changes are already synchronized with a server.
- **Credentials use Expo SecureStore.** Avoid storing tokens or secrets in ordinary application storage or committing environment files.
- **Demo mode is isolated from production API calls.** Use it for local preview and development only.

More detail is available in [Architecture Overview](docs/architecture/overview.md) and [Development Setup](docs/development/setup.md).

## Project structure

```
lifepilot-mobile/
├── app/
│   ├── (auth)/                 # Login and registration routes
│   ├── (tabs)/                 # Home, Planner, Finance, Insights, Profile
│   └── ...                     # Task, transaction, budget, and savings flows
├── src/
│   ├── components/             # Shared UI and feature components
│   ├── database/               # SQLite, migrations, repositories
│   ├── features/               # Planner and finance domain logic
│   ├── hooks/                  # Shared application hooks
│   ├── schemas/                # Runtime validation schemas
│   ├── services/               # API and secure-storage services
│   ├── stores/                 # Zustand stores
│   ├── theme/                  # Design tokens and theming
│   ├── types/                  # Shared TypeScript types
│   └── utils/                  # Shared utilities
├── docs/
│   ├── architecture/
│   └── development/
├── tests/
├── .env.example
├── app.config.ts
└── package.json
```

## Requirements

- Node.js 26 or later (matches the package.json engine and CI configuration).
- npm.
- Android Studio with a compatible Android SDK and an Android emulator, or an Android device.
- Git.

Expo also supports iOS and web tooling, but Android is the primary development and testing target.

## Getting started

1. Clone the repository and enter the project:

   ```bash
   git clone https://github.com/harrisonmuhoro/lifepilot-mobile.git
   cd lifepilot-mobile
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a local environment file:

   ```bash
   cp .env.example .env.local
   ```

4. Review .env.local. Set EXPO_PUBLIC_API_URL to the API endpoint you intend to use. For a Laravel server running on the development computer, the Android emulator commonly reaches the host through http://10.0.2.2:8000/api/v1. A physical device should use the computer’s reachable LAN address instead.

   Only EXPO_PUBLIC_ values are bundled into the client; never put secrets or private keys in these variables.

## Run on Android

Start an emulator from Android Studio Device Manager or connect an Android device, then run:

```bash
npm run android
```

This starts the Expo development server and opens the app on the available Android target.

On Windows, if PowerShell blocks npm scripts, use:

```powershell
npm.cmd run android
```

For additional emulator setup, environment configuration, database migration guidance, and troubleshooting, see [docs/development/setup.md](docs/development/setup.md).

## Quality checks

Run these from the repository root:

| Command              | Purpose                            |
| -------------------- | ---------------------------------- |
| npm run typecheck    | TypeScript validation              |
| npm run lint         | ESLint                             |
| npm run format:check | Prettier verification              |
| npm run format       | Apply Prettier formatting          |
| npm test             | Run Jest tests                     |
| npm run test:ci      | Run tests in CI mode with coverage |

GitHub Actions runs dependency installation, type checking, linting, formatting verification, and the CI test suite on pushes and pull requests targeting main or master.

## Roadmap

| Workstream                                                                                    | Status                                            |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Mobile foundation, navigation, theming, SQLite migrations, API and secure-storage foundations | Implemented                                       |
| Local task planner and task lifecycle                                                         | Implemented; continue verification and refinement |
| Finance transactions, monthly summaries, budgets, savings targets, and currency handling      | Implemented; continue verification and refinement |
| Complete background synchronization and conflict resolution with the Laravel API              | In progress / not complete                        |
| Meaningful Insights and analytics                                                             | Planned; current screen is a placeholder          |

The roadmap describes implementation status at a high level. Check the repository’s current issues and phase specifications for the authoritative scope and acceptance criteria.

## Contributing

Contributions and feedback are welcome. For significant features or architectural changes, open an issue first to discuss the intended behavior and approach.

When submitting a change:

1. Keep the existing modular architecture and data-integrity rules.
2. Add or update tests for behavior changes.
3. Run the relevant quality checks.
4. Describe the change, verification performed, and any known limitations in the pull request.

## License

No license has been specified in this repository yet. Unless and until a license file is added, do not assume that the code is available for reuse, modification, or redistribution.

## Links

- [Repository](https://github.com/harrisonmuhoro/lifepilot-mobile)
- [Issues and feature requests](https://github.com/harrisonmuhoro/lifepilot-mobile/issues)
- [Architecture documentation](docs/architecture/overview.md)
- [Development setup guide](docs/development/setup.md)

---

**LifePilot — Organize your day. Understand your finances. Stay in control.**
