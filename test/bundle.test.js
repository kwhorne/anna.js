const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const { encodeSource, decodeSource, extractSource } = require('../cli/bundle');

const CLI = path.join(__dirname, '..', 'cli', 'anna.js');
const TMP = path.join(__dirname, 'tmp-bundle');

// 1×1 transparent PNG
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64',
);

function run(args, opts = {}) {
	return spawnSync('node', [CLI, ...args], { encoding: 'utf-8', cwd: TMP, ...opts });
}

function bundleMd(name, md, extraArgs = []) {
	const input = path.join(TMP, name + '.md');
	const output = path.join(TMP, name + '.html');
	fs.writeFileSync(input, md, 'utf-8');
	const result = run(['generate', input, output, '--bundle', ...extraArgs]);
	assert.equal(result.status, 0, result.stderr);
	return { html: fs.readFileSync(output, 'utf-8'), result, input, output };
}

const TRICKY = [
	'</script>',
	'</SCRIPT >',
	'<!-- comment -->',
	'<\\/script> already escaped',
	'<\\\\/script> two backslashes',
	'<\\!-- escaped comment',
	'plain \\ backslash and < less-than',
].join('\n');

describe('anna generate --bundle', () => {
	before(() => {
		fs.mkdirSync(TMP, { recursive: true });
		fs.writeFileSync(path.join(TMP, 'pic.png'), PNG);
	});

	after(() => {
		fs.rmSync(TMP, { recursive: true, force: true });
	});

	it('references no local files', () => {
		const md =
			'---\ntitle: B\n---\n\n# Hi\n\n```terminal\n$ ls\n```\n\n---\n\n```playground\nconsole.log(1)\n```\n\n<!-- @stats -->\n- 1 | One\n<!-- @end -->\n';
		const { html } = bundleMd('refs', md);

		assert.doesNotMatch(html, /__ANNA_ROOT__/);
		const localSrc = [...html.matchAll(/\ssrc="([^"]*)"/g)]
			.map((m) => m[1])
			.filter((s) => !s.startsWith('data:') && !/^https?:/.test(s) && !s.includes("'"));
		assert.deepEqual(localSrc, []);
		const hrefs = [...html.matchAll(/<link [^>]*href="([^"]*)"/g)].map((m) => m[1]);
		for (const href of hrefs) assert.match(href, /^https:\/\//);
		assert.match(html, /Anna\.initialize/);
		assert.match(html, /dependencies: \[\]/);
	});

	it('inlines local images and background images', () => {
		const md =
			'---\ntitle: Img\n---\n\n![pic](pic.png)\n\n---\n\n<!-- .slide: data-background-image="pic.png" -->\n# Bg\n';
		const { html } = bundleMd('img', md);
		assert.match(html, /<img src="data:image\/png;base64,/);
		assert.match(html, /data-background-image="data:image\/png;base64,/);
	});

	it('warns about missing images but still builds', () => {
		const { html, result } = bundleMd('missing', '---\ntitle: M\n---\n\n![x](nope.png)\n');
		assert.match(result.stderr, /not found: nope\.png/);
		assert.match(html, /src="nope\.png"/);
	});

	it('inlines local fonts as woff only', () => {
		const { html } = bundleMd('fonts', '---\ntitle: F\ntheme: league\n---\n\n# Hi\n');
		assert.match(html, /url\("data:font\/woff;base64,/);
		assert.doesNotMatch(html, /\.eot/);
	});

	it('embeds the speaker view', () => {
		const { html } = bundleMd('notes', '---\ntitle: N\n---\n\n# Hi\n\nNote:\nSay hi\n');
		assert.match(html, /window\.AnnaNotesHTML = "/);
		// the embedded page must not contain a raw "<" that could end the script
		const literal = html.match(/window\.AnnaNotesHTML = (".*?");<\/script>/s)[1];
		assert.doesNotMatch(literal, /</);
		assert.match(JSON.parse(literal), /<!doctype html>|<html/i);
	});

	it('ships highlight.js only when there is code', () => {
		const noCode = bundleMd('nocode', '---\ntitle: X\n---\n\n# Hi\n').html;
		const withCode = bundleMd('code', '---\ntitle: X\n---\n\n```js\nlet a = 1;\n```\n').html;
		assert.doesNotMatch(noCode, /registerPlugin\( 'highlight'/);
		assert.ok(withCode.length > noCode.length + 200000);
	});

	it('ignores --pwa with a warning', () => {
		const { result } = bundleMd('pwa', '---\ntitle: P\n---\n\n# Hi\n', ['--pwa']);
		assert.match(result.stderr, /--pwa is ignored/);
		assert.equal(fs.existsSync(path.join(TMP, 'sw.js')), false);
	});

	it('keeps the embedded source from breaking the page', () => {
		const { html } = bundleMd('tricky', '---\ntitle: T\n---\n\n# Hi\n\n' + TRICKY + '\n');
		const tag = html.match(/<script type="text\/anna-markdown"[^>]*>([\s\S]*?)<\/script>/);
		assert.ok(tag);
		assert.doesNotMatch(tag[1], /<\/script|<!--/i);
		assert.match(html, /<\/body>\n<\/html>\n$/);
	});
});

describe('anna unpack', () => {
	before(() => {
		fs.mkdirSync(TMP, { recursive: true });
	});

	after(() => {
		fs.rmSync(TMP, { recursive: true, force: true });
	});

	it('round-trips the Markdown source exactly', () => {
		const md = '---\ntitle: Round trip\n---\n\n# Æøå 🎉\n\n' + TRICKY + '\n\nNote:\nNotes\n';
		const { output, input } = bundleMd('round', md);
		const out = path.join(TMP, 'recovered.md');
		const result = run(['unpack', output, out]);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(fs.readFileSync(out, 'utf-8'), fs.readFileSync(input, 'utf-8'));
	});

	it('defaults to the original filename and refuses to overwrite', () => {
		const { output } = bundleMd('original-name', '---\ntitle: O\n---\n\n# Hi\n');
		fs.mkdirSync(path.join(TMP, 'sub'), { recursive: true });
		const copy = path.join(TMP, 'sub', 'shared.html');
		fs.copyFileSync(output, copy);

		assert.equal(run(['unpack', copy]).status, 0);
		assert.ok(fs.existsSync(path.join(TMP, 'sub', 'original-name.md')));

		const again = run(['unpack', copy]);
		assert.equal(again.status, 1);
		assert.match(again.stderr, /already exists/);
		assert.equal(run(['unpack', copy, '--force']).status, 0);
	});

	it('rejects files without an embedded source', () => {
		const plain = path.join(TMP, 'plain.html');
		const input = path.join(TMP, 'plain.md');
		fs.writeFileSync(input, '---\ntitle: P\n---\n\n# Hi\n');
		execFileSync('node', [CLI, 'generate', input, plain]);
		const result = run(['unpack', plain]);
		assert.equal(result.status, 1);
		assert.match(result.stderr, /no embedded Markdown/);
	});
});

describe('source encoding', () => {
	it('is lossless and script-safe', () => {
		const samples = [TRICKY, '', 'no specials', '<\\\\\\!--', '<!--<!--</script></script>'];
		for (const s of samples) {
			const enc = encodeSource(s);
			assert.doesNotMatch(enc, /<\/script|<!--/i);
			assert.equal(decodeSource(enc), s);
		}
	});

	it('returns null when there is no source', () => {
		assert.equal(extractSource('<html></html>'), null);
	});
});
