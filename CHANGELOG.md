# Changelog

## 1.2.0

### New
- **`anna generate --bundle`**: one self-contained HTML file with CSS, JavaScript, fonts, images and speaker view inlined. The Markdown source is embedded, and **`anna unpack`** gets it back.
- **`anna verify`**: checks a presentation before you present it. Static checks (JavaScript syntax in playgrounds, missing images and links, unclosed components, poll and step mistakes) and, with Puppeteer, runs every playground and parses every Mermaid diagram. `--strict` and `--json` for CI.
- **Workshop mode in `anna live`**: attendees get the playground on the current slide in an editor on `/audience`, and press Done or I'm stuck; the presenter sees the progress under the playground (W hides it).
- The `/audience` page now shows the polls and Q&A on the current slide.
- The QR code on `/qr` is made locally, so `anna live` works on a network without internet, and the audience URL is no longer sent to a third-party service.
- `anna ai` knows all Anna syntax (components, playground, poll, Q&A).

### Fixed
- Component markers inside code blocks and inline code were expanded as components.
- Playground code could be changed by the Markdown parser on the way to the browser.
- HTML, CSS and multi-file playgrounds showed nothing.
- Poll result bars in the presenter view stayed at 0%.
- Votes and Q&A were lost when `anna live` rebuilt the file: polls, Q&A and playgrounds now get IDs from their content.
- `anna ai` could write an empty file when the model returned no text.
- `anna serve` and `anna live` did not work after `npm install -g`: Express and Socket.IO are now dependencies.
- The markdown and search plugins leaked variables such as `j` and `matches` into the global scope.

### Changed
- **Requires Node.js 20 or newer** (was 16.7).
- Express 5, and all dependencies updated.
- `anna live` serves the presenter view only to this machine and requires the presenter token for slide changes; audience input is validated.
- ESLint now checks `cli/`, `plugin/`, `js/` and `test/`, and GitHub Actions runs the tests on every pull request.
