# Highlight & Save — Chrome Extension

Select text on any webpage, save it as a highlight, and browse, summarize, or delete your saved highlights — directly on the page or from the toolbar popup.

## What's in this folder

| File | Purpose |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `content.js` / `content.css` | Runs on every page. Detects text selection, shows the save bubble, restores highlights on reload, and handles inline summarization and deletion. |
| `popup.html` / `popup.css` / `popup.js` | Toolbar popup: list of saved highlights with Visit, Summarize, and Delete actions. |
| `icons/` | Toolbar icons (16/48/128px) |

Highlights are stored with `chrome.storage.local` as an array of:
```json
{ "id": "...", "text": "...", "url": "...", "title": "...", "timestamp": 173..., "rangeData": {...}, "summary": "optional" }
```

`rangeData` stores the XPath position of the selection so highlights can be re-applied exactly on page reload.

## Load it in Chrome (unpacked)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this `highlight-saver` folder.
5. The extension icon should appear in your toolbar (pin it via the puzzle-piece icon if hidden).

> **After updating the code:** click the reload icon on the extension card at `chrome://extensions`, then refresh any open tabs you want the new version to run on.

## How to use it

### Saving a highlight
Select any text on a webpage. A dark bubble appears above the selection — click it. The text turns yellow and is saved locally.

### Inline summarize
After saving, the bubble stays open showing **✦ Summarize** and **✕ Delete** buttons. Click **✦ Summarize** to generate an AI summary right there on the page (requires an OpenAI API key — see Settings). The summary is shown in the bubble and saved so it appears in the popup too.

### Revisiting a highlight
Highlights reappear as yellow marks when you return to the page. Click any yellow mark to see a bubble with:
- The **summary** (if one exists)
- **✦ Summarize** button (if not yet summarized)
- **✕ Delete** — removes the mark from the page and deletes it from storage instantly

### Popup
Click the toolbar icon to open the popup and see all saved highlights, newest first. Each card has:
- **↗ Visit** — opens the source page in a new tab
- **Summarize** — generate a summary via OpenAI
- **Delete** — remove the highlight

### Settings (OpenAI API key)
Click **⚙** in the popup header to open settings. Paste your OpenAI API key and click **Save key**. Once saved, only the **Clear** button is shown. The key is stored in `chrome.storage.local`, scoped to your browser profile.

## Notes

- **Highlights restore on page reload** using an XPath-based approach with a fuzzy text-search fallback. Works on static pages and SPAs (React, Next.js, etc.) via a MutationObserver.
- **Cross-element selections** (e.g. text spanning multiple `<p>` or `<div>` tags) are fully supported — each text node gets its own `<mark>` element.
- **Summarization** calls `api.openai.com` directly from the extension using your key — there is no backend server.
- **Model**: `gpt-4o-mini` (fast, cheap). Change `OPENAI_MODEL` in `popup.js` to use a different model.
- **If you see "Extension context invalidated"**: this means the extension was reloaded while the tab was open. Refresh the tab to restore full functionality.

## Roadmap / Future Features

### Organisation
- **Tags & collections** — label highlights with custom tags (e.g. "research", "quotes") and filter the popup list by tag.
- **Search** — full-text search across all saved highlights directly from the popup.
- **Sort & filter** — sort by date, domain, or tag; filter to highlights from the current tab only.
- **Highlight colour picker** — choose from multiple highlight colours so different topics can be colour-coded.

### Export & Sync
- **Export to Markdown / CSV / JSON** — one-click download of all highlights in a portable format.
- **Clipboard copy** — copy a highlight's text (and summary) to the clipboard from the popup card.
- **Chrome sync storage** — opt-in to `chrome.storage.sync` so highlights roam across signed-in Chrome profiles.
- **Notion / Obsidian integration** — push highlights directly to a Notion database or Obsidian vault.

### AI & Summaries
- **Bulk summarise** — summarise all unsummarised highlights in one click.
- **Ask a question about a highlight** — small chat input on each card for follow-up questions via OpenAI.
- **Provider choice** — swap between OpenAI, Anthropic Claude, or a local Ollama model.
- **Auto-summarise on save** — generate a summary immediately when a highlight is saved.

### UX & Polish
- **Context menu integration** — right-click selected text → "Save Highlight".
- **Keyboard shortcut** — configurable shortcut (e.g. `Alt+H`) to save without clicking the bubble.
- **Undo** — briefly show an "Undo" option after saving for accidental highlights.
- **Better icon** — a more polished toolbar icon at all sizes.
- **Dark mode popup** — respect `prefers-color-scheme: dark` in the popup UI.

### Privacy & Security
- **Encrypted key storage** — wrap the OpenAI API key with the Web Crypto API before writing to storage.
- **Optional backend proxy** — route summarisation calls through a user-hosted server so the API key never touches browser storage.
