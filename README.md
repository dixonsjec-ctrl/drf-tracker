# DRF Tracker

Kaizenat's tracker for accounts → sales review → DRF (approved / rejected / pending), with weekly review reports.

**Live:** https://dixonsjec-ctrl.github.io/drf-tracker/

- The website is published automatically by GitHub Pages from this repository's `main` branch.
- Data and logins live in Firebase (project `progress-7d339`). No account data is stored in this repository.
- Access is controlled by `firebase/firestore.rules` (published in the Firebase console): only the owner and people added under **Settings → Team** can read or change data.
