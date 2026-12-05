# Backup Policy — AcademicCore Face Recognition Attendance Engine

> **Status:** **ACTIVE** (Initial verified backup created) & **PLANNED** (Automated backup scripts under `scripts/backup/`).

## Purpose

Defines backup, exclusion, verification, and recovery rules to protect the existing AcademicCore project and future biometric module data.

## 1. Verified Baseline Backup (Completed)

- **Backup Location:** `C:\Users\LENOVO\Downloads\AcademicCore-Backups\dashboard_backup_20261203_173612`
- **Manifest:** `C:\Users\LENOVO\Downloads\AcademicCore-Backups\dashboard_backup_20261203_173612\BACKUP_MANIFEST.json`
- **Contents:** 379 files (`3,644,334` bytes) including full `.git` history, tracked/modified files, untracked files, configs, and documentation.
- **Excluded Directories:** `node_modules`, `dist`, `.kilo` (plus `.venv`, `__pycache__`, `build`, caches when present).
- **Excluded Sensitive Files:** `.env` (verified absent from backup and intact in original workspace).
- **Verification:** Per-file SHA-256 checksum comparison and `.git` work-tree validation (`BACKUP_VERIFIED=TRUE`).

## 2. Ongoing Backup Rules

1. **Never overwrite an existing backup:** Always write to a new timestamped directory (`YYYYMMDD_HHMMSS`).
2. **Exclude large caches & raw secrets:** Exclude `node_modules`, `.venv`, `__pycache__`, `dist`, `build`, and private `.env` / credential files from repository snapshots; back up secrets separately via secure vault procedures.
3. **Biometric Data Backups (PLANNED):** Once biometric storage is implemented, encrypted embedding backups will be stored separately from source code with key separation and documented retention limits.
4. **Pre-Milestone Checkpoints (PLANNED):** Run `scripts/backup/` verification before major database migrations, branch merges, or production deployments.
