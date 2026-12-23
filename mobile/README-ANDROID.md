# Android App (`.apk`) для Kido Desk SMM Studio

У вас есть **два** способа пользоваться приложением на Android:

## Способ 1 — Прямо сейчас (без сборки `.apk`)
1. Запустите на ПК **`Kido Desk SMM Studio 1.0.0.exe`** (или `npm run dev:server`).
2. Откройте раздел **Playwright** → блок **«Подключение Android-приложения»** и скопируйте адрес вида `http://192.168.x.x:4789`.
3. Откройте этот адрес в Chrome на Android-телефоне (в той же Wi-Fi сети) → меню `⋮` → **«Добавить на главный экран / Установить приложение»**.
4. Разрешите уведомления — будут приходить напоминания за **3 дня** до поста, за **4 дня** до Reels и алерты **2FA / повторного входа**.

## Способ 2 — Сборка нативного `.apk` (через GitHub Actions)
На этом ПК нет Android SDK / Java, поэтому готов workflow `.github/workflows/build-android.yml`:
1. Создайте репозиторий на GitHub и запушьте папку `d:\IT\Kido Desk SMM Studio`.
2. Перейдите во вкладку **Actions → Build Android APK → Run workflow**.
3. Скачайте готовый `app-debug.apk` из Artifacts и установите на телефон.
4. В разделе **Playwright → Адрес ПК для APK** укажите `http://<IP-вашего-ПК>:4789`.
