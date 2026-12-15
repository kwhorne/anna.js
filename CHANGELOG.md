# Changelog

## Unreleased

### New
- **Laser pointer in the phone remote**: tap ● for a pad with the slide's shape; a red dot follows your finger at the same spot on the main screen and goes away when you lift it.

## 1.4.0

### New
- **Phone remote in `anna live`** (`/remote`): next and previous slide (buttons or swipe), black screen, your speaker notes, the next slide's title, a timer, attendees connected, workshop progress and questions. Open it from the speaker view (📱 Phone remote) with a QR code that holds a secret link and is only served to the presenter's machine.

### Fixed
- With `anna live`, a deck with polls or Q&A loaded the live plugin twice, so the presenter page connected to the server twice.
- The speaker view listed the first slide twice under "Time per slide" until you left it.

## 1.3.0

### New
- **`anna export --article`**: the presentation as one scrolling page to read. Every slide is a section, speaker notes become the text, playgrounds stay runnable and terminals type as they scroll into view. Works with `--bundle`.
- **Live panel in the speaker view** with `anna live`: attendees connected, Done/Stuck progress for the playgrounds on the current slide, and all Q&A questions sorted by votes, with a ✓ to mark them answered. Only the presenter sees it.

### Fixed
- With `anna live`, the slide previews in the speaker view moved the audience to their slide: attendees followed the "Next" preview, one slide ahead of the presenter.
- A blank line between commands in a ```` ```terminal ```` block split the block into paragraphs: the next command ended up in the previous command's output. Terminal output with `<` or `&` was read as HTML.
- Headings in the comparison and card components were dark on the dark card in light themes.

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
