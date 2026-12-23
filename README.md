# Kido Desk SMM Studio

Отдельный сервис (независимый от `kido-desk.com.kg`) для планирования и публикации контента в **Instagram** и **Threads** с использованием **Playwright** и **Google Material Design 3**.

## Что внутри
- **Десктоп `.exe` (Windows)** (`release/Kido Desk SMM Studio 1.0.0.exe`): работает в трее, присылает нативные Windows-уведомления за **3 дня до поста**, за **4 дня до Reels** и при запросе **повторного входа / 2FA**.
- **Android-приложение**: installable PWA по локальной сети прямо сейчас + готовый проект Capacitor + GitHub Actions для сборки `.apk`.
- **Playwright**: использует ваш системный Google Chrome с сохранённым профилем (минимальный риск блокировки и 0 токенов на публикацию).
- **Готовый контент-план на 4 недели (28 карточек)**:
  - Instagram: **2 статичных поста + 1 Reels** каждую неделю.
  - Threads: **4 текстовых поста + тематические фото** каждую неделю.
  - Аудитории: мамы и папы Бишкека, детские магазины одежды/игрушек, детские мебельные магазины.
- **MCP-сервер** (`mcp/server.mjs`): даёт AI-агенту прямой доступ к контент-плану, аналитике и уведомлениям.

## Запуск из исходников
```powershell
npm.cmd install
npm.cmd run build:web
npm.cmd run dev:server   # API + Android PWA на http://0.0.0.0:4789
npm.cmd run start:desktop # Electron окно
npm.cmd run build:exe     # Сборка портативного .exe
```

## Подключение MCP-сервера
```json
{
  "mcpServers": {
    "kido-smm-studio": {
      "command": "node",
      "args": ["d:\\IT\\Kido Desk SMM Studio\\mcp\\server.mjs"]
    }
  }
}
```
