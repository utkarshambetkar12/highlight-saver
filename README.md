# Highlight & Save — Chrome Extension

Select text on any webpage, save it as a highlight, and browse/delete/summarize
your saved highlights from the toolbar popup.

## What's in this folder

| File | Purpose |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `content.js` / `content.css` | Runs on every page. Detects text selection, shows the "Save Highlight?" bubble, saves to storage, draws a visual `<mark>` on the page. |
| `popup.html` / `popup.css` / `popup.js` | The toolbar popup: list of saved highlights, delete, and the OpenAI-powered Summarize button. |
| `icons/` | Toolbar icons (16/48/128px) |

Highlights are stored with `chrome.storage.local` as an array of:
```json
{ "id": "...", "text": "...", "url": "...", "title": "...", "timestamp": 173..., "summary": "optional" }
```

## Load it in Chrome (unpacked)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this `highlight-saver` folder.
5. The yellow highlighter icon should appear in your toolbar (pin it via the puzzle-piece icon if it's hidden).

## How to use it

1. **Save a highlight**: select any text on a webpage. A small dark "Save Highlight?" bubble appears above the selection — click it. The text turns yellow on the page and is saved locally.
2. **Review highlights**: click the toolbar icon to open the popup and see all saved highlights, newest first.
3. **Delete**: click **Delete** on any card.
4. **Summarize (optional)**: click the ⚙ icon in the popup, paste an OpenAI API key, click **Save key**. Now each card's **Summarize** button will call OpenAI and show a short summary, which is cached with that highlight.

## Notes and known limitations (worth knowing as you review this)

- **Highlights don't reappear on the page after a reload.** We save the highlight *data* permanently, and we visually mark the text on the page *at the moment you save it*. Re-finding and re-highlighting that exact text automatically after a page reload/navigation is a bigger feature (needs fuzzy text-matching against the live DOM, since the page HTML can change) — happy to add it if you want persistent in-page highlighting.
- **Cross-element selections**: if a text selection spans multiple HTML elements in a way the browser can't cleanly wrap (e.g. selecting across a `<div>` boundary), the highlight text is still saved correctly, but the on-page yellow mark may be skipped for that particular selection.
- **The OpenAI API key is stored in `chrome.storage.local`**, unencrypted, scoped to your browser profile. Fine for personal use; don't share your profile/extension data if you've added a key.
- **The Summarize call is made directly from the popup to `api.openai.com`** using your key — there's no backend server. This is simplest for a personal tool, but it does mean the key lives in the extension's local storage rather than behind a server you control.
- Model used for summaries: `gpt-4o-mini` (cheap/fast). Change `OPENAI_MODEL` in `popup.js` if you want a different one.
