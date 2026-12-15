const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { buildArticle, slugify } = require('../cli/article');

const CLI = path.join(__dirname, '..', 'cli', 'anna.js');
const TMP = path.join(__dirname, 'tmp-article');

function run(args) {
	return spawnSync('node', [CLI, ...args], { encoding: 'utf-8', cwd: TMP });
}

function article(name, md) {
	const input = path.join(TMP, name + '.md');
	fs.writeFileSync(input, md, 'utf-8');
	return buildArticle(input, { annaRoot: '..' });
}

const sections = (html) => html.match(/<section id="[^"]+">/g) || [];

describe('anna export --article', () => {
	before(() => fs.mkdirSync(TMP, { recursive: true }));
	after(() => fs.rmSync(TMP, { recursive: true, force: true }));

	it('makes every slide a section, vertical slides included, and notes the text', () => {
		const html = article(
			'basic',
			'---\ntitle: Deck\n---\n\n# Deck\n\n---\n\n## One\n\nPoint\n\nNote:\nThe **longer** explanation.\n\n---\n\n## Two\n\n--\n\n## Two, detail\n',
		);
		assert.equal(sections(html).length, 4);
		assert.match(html, /<div class="article-notes">\n<p>The <strong>longer<\/strong> explanation\.<\/p>\n<\/div>/);
		// No presentation framework
		assert.doesNotMatch(html, /js\/anna\.js|Anna\.initialize|aside class="notes"/);
		assert.match(html, /<body class="anna-article article-dark">/);
	});

	it('adds a header from the frontmatter only when the first slide has no <h1>', () => {
		const withH1 = article('h1', '---\ntitle: Deck\n---\n\n# Deck\n\n---\n\n## A\n');
		assert.doesNotMatch(withH1, /article-header/);

		const without = article('noh1', '---\ntitle: My <Talk>\nauthor: Kari\ntheme: white\n---\n\n## A\n');
		assert.match(without, /<header class="article-header">\n\t+<h1>My &lt;Talk&gt;<\/h1>\n\t+<p class="article-author">Kari<\/p>/);
		assert.match(without, /article-light/);
	});

	it('lists the sections in a table of contents from four headings', () => {
		const few = article('few', '## A\n\n---\n\n## B\n\n---\n\n## C\n');
		assert.doesNotMatch(few, /article-toc/);

		const many = article('many', '## Æble\n\n---\n\n## Two\n\n---\n\n## Two\n\n---\n\n## Four\n');
		assert.match(many, /<li><a href="#aeble">Æble<\/a><\/li>/);
		assert.match(many, /<li><a href="#two-2">Two<\/a><\/li>/);
		assert.match(many, /<section id="two-2">/);
	});

	it('shows polls as a list and leaves out Q&A', () => {
		const html = article('live', '## Poll\n\n```poll Pick <one>\n- A & B\n- C\n```\n\n---\n\n## Q\n\n```qa Ask\n```\n');
		assert.match(html, /<figure class="article-poll">\n<figcaption>Pick &lt;one&gt;<\/figcaption>\n<ul>\n<li>A &amp; B<\/li>\n<li>C<\/li>\n<\/ul>\n<\/figure>/);
		assert.doesNotMatch(html, /live-poll|live-qa|socket\.io/);
	});

	it('includes only the plugins the slides use', () => {
		const plain = article('plain', '## Text only\n');
		assert.match(plain, /plugin\/article\/article\.css/);
		assert.doesNotMatch(plain, /highlight|terminal|playground|mermaid|components/);

		const rich = article(
			'rich',
			'## Code\n\n```js\nlet a = 1;\n```\n\n```terminal\n$ ls\n```\n\n```playground\nconsole.log(1)\n```\n\n```mermaid\ngraph LR\nA-->B\n```\n',
		);
		for (const f of ['highlight/highlight.js', 'terminal/terminal.js', 'playground/playground.js', 'mermaid/mermaid.css', 'lib/css/monokai.css']) {
			assert.ok(rich.includes(f), f);
		}
	});

	it('writes <name>.article.html, and a self-contained file with --bundle', () => {
		const input = path.join(TMP, 'cli.md');
		const md = '---\ntitle: CLI\n---\n\n## Hello\n\n```playground\nconsole.log("hi")\n```\n\nNote:\nSaid out loud.\n';
		fs.writeFileSync(input, md, 'utf-8');

		const plain = run(['export', input, '--article']);
		assert.equal(plain.status, 0, plain.stderr);
		assert.ok(fs.existsSync(path.join(TMP, 'cli.article.html')));

		const out = path.join(TMP, 'cli.single.html');
		const bundled = run(['export', input, '--article', out, '--bundle']);
		assert.equal(bundled.status, 0, bundled.stderr);
		assert.match(bundled.stdout, /self-contained/);
		const html = fs.readFileSync(out, 'utf-8');
		// Scripts with "<!--" are inlined as data: URIs; nothing else is loaded
		assert.doesNotMatch(html, /<link rel="stylesheet"|<script src="(?!data:)/);
		assert.match(html, /Said out loud/);

		const back = path.join(TMP, 'back.md');
		const unpacked = run(['unpack', out, back]);
		assert.equal(unpacked.status, 0, unpacked.stderr);
		assert.equal(fs.readFileSync(back, 'utf-8'), md);
	});

	it('refuses generated HTML as input', () => {
		const input = path.join(TMP, 'deck.html');
		fs.writeFileSync(input, '<!doctype html>', 'utf-8');
		const result = run(['export', input, '--article']);
		assert.equal(result.status, 1);
		assert.match(result.stderr, /needs the Markdown file/);
	});

	it('makes readable, unique-able slugs', () => {
		assert.equal(slugify('Hvorfor Markdown?'), 'hvorfor-markdown');
		assert.equal(slugify('Før og etter'), 'for-og-etter');
		assert.equal(slugify('???'), 'section');
	});
});
