# Anna.js

A Markdown-first presentation framework for the web. Terminal animations, live code playgrounds with syntax highlighting, Mermaid diagrams, AI generation, live audience interaction, offline PWA mode, and 11 themes.

## Installation

```bash
npm install -g @kwhorne/anna.js
```

## Quick Start

```bash
anna init my-presentation          # scaffold a new project
anna generate slides.md            # generate HTML from Markdown
anna generate slides.md --watch    # regenerate on changes
anna generate slides.md --bundle   # one self-contained HTML file to share
anna unpack slides.html            # get the Markdown back from a bundle
anna verify slides.md              # check playgrounds, diagrams, links
anna serve slides.md               # dev server with live reload
anna live slides.md                # live server: polls, Q&A, reactions, workshop mode, phone remote
anna ai "Intro to Kubernetes"      # AI-generated presentation
anna ai refine slides.md           # improve existing slides with AI
anna ai translate slides.md --lang en  # translate to another language
anna export slides.md              # export to PDF
anna export slides.md --article    # a page to read: notes become the text
```

## Example

`````markdown
---
title: My Presentation
theme: moon
transition: slide
---

# Welcome

---

## Fragments

<!-- .fragments -->
- Revealed one at a time
- Using arrow keys

--

### Vertical sub-slide

---

```mermaid
graph LR
    A[Idea] --> B[Markdown] --> C[Presentation]
```

---

```terminal
$ anna init demo
  ✓ Created slides.md

$ anna generate slides.md
  ✓ slides.md → slides.html
```

---

```playground
console.log("Hello, Anna.js!");
```

---

<!-- .slide: data-background="#4d7e65" -->

## Custom Background

---

Note:
Speaker notes — press S to open.

---

# Thanks!
`````

## Syntax

| Syntax | Function |
|---|---|
| `---` | Horizontal slide separator |
| `--` | Vertical slide separator |
| `<!-- .fragments -->` | Animate each list item |
| `<!-- .fragment -->` | Make paragraph a fragment |
| `<!-- .slide: data-background="#hex" -->` | Background color |
| `<!-- .slide: data-background-image="img.jpg" -->` | Background image |
| `![alt](image.jpg)` | Image (auto-scaled) |
| `Note:` | Speaker notes |
| ` ```terminal ` | Animated terminal with typing effect |
| ` ```mermaid ` | Diagrams (flowchart, sequence, gantt) |
| ` ```playground ` | Live code editor (JS, HTML, CSS) |
| ` ```playground multi ` | Multi-file editor (JS + HTML + CSS tabs) |
| ` ```playground step ` | Step-by-step code with diff highlighting |
| ` ```poll ` | Live poll (requires `anna live`) |
| ` ```qa ` | Live Q&A (requires `anna live`) |
| `<!-- @columns -->` | Multi-column layout |
| `<!-- @comparison -->` | Side-by-side pros/cons |
| `<!-- @timeline -->` | Vertical timeline |
| `<!-- @quote -->` | Styled blockquote with attribution |
| `<!-- @stats -->` | Big number statistics |
| `<!-- @cards -->` | Card grid layout |
| `<!-- @image-text -->` | Image + text side-by-side |
| `<!-- @icon-list -->` | Icon list with descriptions |
| `<!-- @component -->` | Define a reusable component |
| `<!-- @use -->` | Use a defined component |

## Frontmatter

```yaml
---
title: Title
author: Name
theme: league        # 11 themes available
transition: slide    # slide, fade, convex, concave, zoom, none
controls: true
progress: true
center: true
hash: true
autoSlide: 0
loop: false
---
```

## Terminal Slides

Commands are typed out character by character. Each command group is a fragment step.

````markdown
```terminal
$ npm install anna.js
added 42 packages in 2.3s

$ anna generate slides.md
✓ slides.md → slides.html
```
````

## Live Code Playground

Runnable code directly in slides — perfect for workshops and tutorials. Built-in syntax highlighting with a Tokyo Night color scheme. Ctrl+Enter to run.

````markdown
```playground
const name = "Anna";
console.log(`Hello, ${name}!`);
```

```playground html
<h1 style="color: coral">Hello!</h1>
```
````

Supports JavaScript, HTML, and CSS. Sandboxed execution.

### Multi-file Playground

Edit JS, HTML, and CSS in tabs with combined output:

````markdown
```playground multi
=== js
document.getElementById('msg').textContent = 'Hello!';
=== html
<div id="msg">Loading...</div>
=== css
#msg { color: coral; font-size: 2em; }
```
````

### Step-by-step Code

Build code incrementally across slides with visual diffs — added lines are highlighted in green:

````markdown
```playground step 1
const x = 1;
console.log(x);
```
````

On the next slide:

````markdown
```playground step 2
const x = 1;
const y = 2;
console.log(x + y);
```
````

### Enhanced Console

The JavaScript playground captures `console.log()`, `console.error()`, `console.warn()`, `console.info()`, `console.table()`, `console.clear()`, `console.group()` / `console.groupEnd()`, and shows the return value of the last expression.

## Mermaid Diagrams

Flowcharts, sequence diagrams, gantt charts, and more. Theme auto-matches your presentation.

````markdown
```mermaid
sequenceDiagram
    User->>CLI: slides.md
    CLI->>HTML: Generate
    HTML-->>User: slides.html
```
````

Mermaid is loaded from CDN by default. Use `--offline` to bundle it locally (see [Offline & PWA](#offline--pwa)).

## Dev Server

Live-reloading dev server — edit your Markdown and see changes instantly:

```bash
anna serve slides.md               # start on port 3000
anna serve slides.md --port 8080   # custom port
anna serve slides.md --open        # auto-open browser
```

Uses Server-Sent Events for reload — no browser extension needed. The server watches your `.md` file, rebuilds on every save, and pushes a reload signal to all connected browsers.

## Anna Live

Real-time audience interaction — polls, Q&A, and emoji reactions during presentations:

```bash
anna live slides.md                # start on port 4000
anna live slides.md --port 8080   # custom port
anna live slides.md --open        # auto-open browser
```

Share the audience URL or QR code — attendees participate from their phones.

| Route | Description |
|-------|-------------|
| `/` | Presenter view (full presentation + live widgets) |
| `/audience` | Audience view (mobile-friendly polls, Q&A, reactions, and the current slide's playground) |
| `/qr` | QR code page for sharing (made locally, works without internet) |
| `/remote` | Phone remote for the presenter (open it from the speaker view, see below) |

### Live Polls

````markdown
```poll What is your favorite language?
- JavaScript
- Python
- Rust
- Go
```
````

Animated bar charts update in real-time as the audience votes. One vote per person per poll.

### Live Q&A

````markdown
```qa Ask me anything!
```
````

The audience submits and upvotes questions. Questions are sorted by popularity in real-time.

### Workshop Mode

When the presenter moves to a slide with a `playground`, the same code appears on every attendee's `/audience` page in a real editor they can change and run. Attendees press **✓ Done** or **🙋 I'm stuck**, and the presenter sees the progress under the playground on the main screen:

```
✓ 12 of 30 done  ·  🙋 3 stuck
```

- Nothing to configure: any playground in a deck served with `anna live` works this way.
- Progress is anonymous and only sent to the presenter view. Only attendees who are still connected are counted; their status comes back when they reconnect.
- Attendees' code changes are kept when the presenter moves on and comes back. **↺ Reset code** returns to the code on the slide.
- Fixing a typo in the Markdown during the workshop updates the code on attendees' screens right away. Votes and progress are kept, because polls, Q&A and playgrounds get IDs from their content.
- Press **W** in the presenter view to hide or show the progress.
- The speaker view (**S**) shows the same progress privately, with the number of connected attendees and the Q&A questions. See [Speaker View](#speaker-view).

### Phone Remote

Control the presentation from your phone: big ◀ ▶ buttons (or swipe), a black-screen toggle, a laser pointer, your speaker notes for the current slide, the next slide's title, a timer and the clock — and the same live information as the speaker view: attendees connected, workshop progress and questions.

1. Press **S** for the speaker view, then **📱 Phone remote**.
2. Scan the QR code with your phone on the same network.

**Laser pointer:** tap **●** on the phone. A pad with the slide's shape appears: put your finger on it and a red dot shows at the same spot on the main screen, and follows your finger. Lift the finger and the dot goes away. Tap **●** again for your notes and swiping.

- The link holds a secret made when `anna live` starts. Anyone with it can change your slides, so don't show the code on the main screen. It is in the URL fragment, which the browser never sends to the server, and the page takes it out of the address bar. The QR code is only served to the presenter's own machine (`/remote/qr`).
- After a restart of `anna live` the old link stops working: scan again.
- The remote changes slides through the presenter page, so that page must be open. The remote says when it isn't.
- Like the rest of `anna live`, it uses plain HTTP on the local network.
- Marking a question as answered on the phone is kept on the phone; the speaker view keeps its own.

### Emoji Reactions

A floating reaction bar (👍 ❤️ 😂 🎉 🤔) appears at the bottom of the screen. Emojis float upward with a fade animation when sent.

## AI Generation

Generate a complete presentation from an outline or topic:

```bash
anna ai outline.txt
anna ai "Introduction to Kubernetes" --theme moon
anna ai notes.txt --lang no
```

Uses the Claude API. Requires `ANTHROPIC_API_KEY` and `npm install @anthropic-ai/sdk`.

### AI Refine

Improve an existing presentation — better visual balance, speaker notes, fragment pacing, and theme fit:

```bash
anna ai refine slides.md                  # → slides-refined.md
anna ai refine slides.md -o slides-v2.md  # custom output
```

### AI Translate

Translate a presentation while preserving all Markdown/Anna.js syntax:

```bash
anna ai translate slides.md --lang en     # → slides-en.md
anna ai translate slides.md --lang ja -o slides-japanese.md
```

Translates slide content, speaker notes, and Mermaid diagram labels. Keeps code blocks, terminal commands, and technical terms intact.

## Offline & PWA

Bundle Mermaid locally and generate a Progressive Web App for fully offline presentations:

```bash
anna generate slides.md --offline          # download & bundle mermaid.js locally
anna generate slides.md --pwa             # generate manifest.json + service worker
anna generate slides.md --offline --pwa   # full offline installable presentation
```

`--offline` downloads `mermaid.min.js` once to `lib/js/` and references it locally instead of the CDN. Perfect for conferences and classrooms without reliable WiFi.

`--pwa` generates:
- `manifest.json` — title, theme color, and display mode from your frontmatter
- `sw.js` — service worker with cache-first strategy, pre-caching all presentation assets

Combine both flags for a presentation that can be installed as a standalone app and works completely offline.

## Single-File Bundle

Package a presentation as one self-contained `.html` file — easy to email, AirDrop, attach to a calendar invite, or host anywhere:

```bash
anna generate slides.md --bundle            # one file, Mermaid from CDN
anna generate slides.md --bundle --offline  # also inline Mermaid (~4 MB extra)
anna unpack slides.html                     # recover slides.md from the bundle
```

`--bundle` inlines everything the presentation uses: CSS, JavaScript, plugins, local fonts (WOFF only), local images and background images, and the speaker view (press `S`). highlight.js is included only when the slides contain code. A deck without code blocks is about 0.4 MB; with code (syntax highlighting) about 1.1 MB; `--offline` adds about 4 MB for Mermaid.

The original Markdown is embedded in the file, so whoever receives it can get the source back with `anna unpack` — byte for byte. `unpack` writes next to the HTML file using the original filename, and refuses to overwrite an existing file unless you pass `--force`.

Not inlined: Google Fonts used by some themes (the slides fall back to a system font offline), Mermaid without `--offline`, Socket.IO for `anna live` widgets, and remote image URLs. Images in `anna unpack` output stay as references; the files themselves are only inside the HTML. `--pwa` is ignored with `--bundle`.

## Article Export

Turn the same Markdown file into a page to read after the talk — a handout, a blog post, or course notes:

```bash
anna export slides.md --article                    # → slides.article.html
anna export slides.md --article --bundle           # one self-contained file
anna export slides.md --article notes.html         # custom output name
```

Every slide becomes a section of one scrolling page, and its speaker notes (`Note:`) become the text under it. Playgrounds stay runnable, terminals type their commands when they scroll into view, and code highlighting, Mermaid diagrams and components work as in the presentation. Vertical slides follow their parent. With four or more headings the page gets a table of contents; if the first slide has no `#` heading, the title and author from the frontmatter are used as the page header. Dark themes give a dark article, light themes a light one.

Polls are shown as a list of options. Q&A needs `anna live` and is left out. Slide backgrounds are not used. `--bundle` works as for presentations (about 80 KB without code, about 0.7 MB with code highlighting), and `anna unpack` gets the Markdown back.

## Verify

Check a presentation before you go on stage, or in CI:

```bash
anna verify slides.md               # static + browser checks
anna verify talks/*.md --strict     # several decks; warnings fail too
anna verify slides.md --no-browser  # static checks only
anna verify slides.md --json        # machine-readable output
```

```
  slides.md  (14 slides, 3 playgrounds, 2 diagrams)
  ✗ slides.md:42  slide 5  [playground] SyntaxError: Unexpected token ')'
  ✗ slides.md:57  slide 6  [playground] Runtime error: TypeError: Cannot read properties of undefined (reading 'name')
  ✗ slides.md:88  slide 9  [mermaid] Syntax error in diagram (unexpected end of diagram)
  ⚠ slides.md:61  slide 7  [component] @stats item "- 10 things" has no "|": use "- VALUE | LABEL".
```

**Static checks** (no extra dependencies): JavaScript syntax in playgrounds, missing local images and slide backgrounds, unclosed code blocks, component blocks without `<!-- @end -->`, stray `@col`/`@vs`, unknown component names, `@use` without a matching `@component`, playground step numbering, polls without a question or with fewer than two options, and unknown theme or transition names.

**Browser checks** (with `npm install puppeteer`): every JavaScript, HTML and multi-file playground runs in its own iframe, and uncaught errors, failed promises and errors in timers are reported. A playground that hangs for more than 5 seconds is reported by line. Every Mermaid diagram is parsed by Mermaid itself. `console.error()` in a playground is not counted as a failure. Mermaid needs network access unless it has been cached with `anna generate --offline`. Puppeteer is found in your project, next to Anna.js, or in the global npm folder (`npm install -g puppeteer`). With `puppeteer-core`, set `PUPPETEER_EXECUTABLE_PATH` to your Chrome.

Exit code is `1` when errors are found (or warnings, with `--strict`), so it works as a CI step.

## Speaker View

Press **S** for an enhanced speaker view:

- **Countdown timer** — green/yellow/red, pulses on overtime
- **Per-slide timing** — real-time tracking
- **Next slide preview**
- **Progress bar** — slide X of Y
- **Three layouts** — Default, Wide, Notes-only
- **Live panel** with `anna live` — attendees connected, Done/Stuck progress for the playgrounds on the current slide, and all Q&A questions sorted by votes. Mark a question as answered with ✓. Only you see it.

Timer and layout persist via localStorage.

## Embed Mode

Slides as web components for blog posts and documentation:

```html
<script src="https://unpkg.com/anna.js/js/anna-embed.js"></script>

<anna-slide theme="moon">
  ## Hello World
  - Point 1
  - Point 2
</anna-slide>

<anna-deck theme="night">
  <anna-slide># Slide 1</anna-slide>
  <anna-slide># Slide 2</anna-slide>
</anna-deck>
```

Shadow DOM, all 11 themes, fragments, and keyboard navigation. One `<script>` tag.

## Components

Reusable slide layouts — no custom HTML needed.

### Built-in Layouts

**Columns:**

````markdown
<!-- @columns -->
### Left Column
Content here.
<!-- @col -->
### Right Column
More content.
<!-- @end -->
````

**Comparison:**

````markdown
<!-- @comparison pros="Pros" cons="Cons" -->
- Fast performance
- Easy to learn
<!-- @vs -->
- Steep learning curve
- Complex setup
<!-- @end -->
````

**Timeline:**

````markdown
<!-- @timeline -->
- **2020** — Project started
- **2021** — First release
- **2023** — Version 2.0
<!-- @end -->
````

**Stats:**

````markdown
<!-- @stats -->
- 10K+ | Downloads
- 99.9% | Uptime
- 50ms | Response Time
<!-- @end -->
````

**Cards, Quote, Image-Text, and Icon List** are also available — see [documentation.md](documentation.md) for all 8 layouts.

### Custom Components

Define once, reuse anywhere:

````markdown
<!-- @component: team-card -->
### {name}
*{role}*
<!-- @end -->

<!-- @use: team-card name="Knut" role="Creator" -->
<!-- @use: team-card name="Anna" role="Designer" -->
````

## Themes

**Dark:** black, night, moon, blood, league (default)
**Light:** white, beige, sky, serif, simple, solarized

## Keyboard Shortcuts

| Key | Function |
|---|---|
| Arrow keys | Navigate between slides |
| Space / N | Next slide |
| P | Previous slide |
| ESC / O | Slide overview |
| S | Speaker notes |
| F | Fullscreen |
| B / . | Pause (black screen) |
| W | Show/hide workshop progress (`anna live`) |

## Development

```bash
npm install
npm run build     # compile SCSS + minify CSS/JS
npm start         # dev server with livereload
npm test          # lint + tests
```

## Plugins

markdown, highlight, notes, math, search, zoom, terminal, mermaid, playground, live, components

## License

MIT - Made with ❤️ from Knut W. Horne ([kwhorne.com](https://kwhorne.com))
