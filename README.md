# PageCraft PDF — Electron Desktop Editor

A lightweight desktop PDF editor built with **Electron**, **pdf-lib**, and **PDF.js**. Runs 100% locally on your computer with **no API key** required.

## Features

- **Open a PDF** via the toolbar button, `Ctrl+O`, or drag & drop
- **Visual page preview & thumbnails** rendered offline inside the desktop window
- **Rotate pages** 90° left or right (`R` / `Shift+R`)
- **Delete pages** (`Delete` key or toolbar button — prevents deleting the last remaining page)
- **Add a second PDF to the end** to combine documents
- **Safe saving:** saves as a **brand-new PDF** (`<name>-edited.pdf`) and **never overwrites** the original or any appended source PDF
- **Open Saved PDF** directly from the confirmation banner
- **Friendly error messages** when opening non-PDF files, empty files, corrupted PDFs, or password-protected PDFs

## How to Run

### Prerequisites
- [Node.js](https://nodejs.org/) (LTS, v18 or newer)

### Steps
```bash
git clone <your-repo-url>
cd pdf-editor-electron
npm install
npm start
```

> **Windows PowerShell tip:** If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd start`.
> If Electron skips its binary download on npm 11+, run `node node_modules/electron/install.js` once before `npm start`.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open PDF |
| `Ctrl+S` | Save as new PDF |
| `←` / `→` | Previous / next page |
| `R` / `Shift+R` | Rotate page right / left |
| `Delete` | Delete selected page |

## Security & Safety

- Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- Source file paths are tracked in the main process and blocked from being overwritten.
- No network requests or API keys are used.
