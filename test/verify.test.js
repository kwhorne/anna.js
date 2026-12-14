const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { parseDocument, staticChecks } = require('../cli/verify');

const CLI = path.join(__dirname, '..', 'cli', 'anna.js');
const TMP = path.join(__dirname, 'tmp-verify');

function write(name, md) {
	const file = path.join(TMP, name);
	fs.writeFileSync(file, md, 'utf-8');
	return file;
}

function check(md) {
	return staticChecks(parseDocument(write('deck.md', md)));
}

function find(issues, pattern) {
	return issues.filter((i) => pattern.test(i.message));
}

const FM = '---\ntitle: T\n---\n\n';

describe('anna verify (static checks)', () => {
	before(() => {
		fs.mkdirSync(TMP, { recursive: true });
		fs.writeFileSync(path.join(TMP, 'ok.png'), Buffer.from('png'));
	});

	after(() => {
		fs.rmSync(TMP, { recursive: true, force: true });
	});

	it('passes a clean deck', () => {
		const issues = check(
			FM +
				'# Hi\n\n![ok](ok.png)\n\n```playground\nconsole.log(1)\n```\n\n---\n\n<!-- @columns -->\nA\n<!-- @col -->\nB\n<!-- @end -->\n',
		);
		assert.deepEqual(issues, []);
	});

	it('reports JavaScript syntax errors with the line in the .md file', () => {
		const md = FM + '# Hi\n\n---\n\n```playground\nconst a = 1;\nconsole.log(a +);\n```\n';
		const [issue] = find(check(md), /SyntaxError/);
		assert.equal(issue.severity, 'error');
		assert.equal(issue.line, 11);
		assert.equal(issue.slide, '2');
	});

	it('checks the js part of multi-file playgrounds', () => {
		const md = FM + '```playground multi\n=== html\n<p></p>\n=== js\nlet = ;\n```\n';
		const [issue] = find(check(md), /SyntaxError/);
		assert.equal(issue.line, 9);
	});

	it('reports missing local images, including slide backgrounds', () => {
		const md =
			FM +
			'![a](missing.png)\n<img src="gone.jpg">\n\n---\n\n<!-- .slide: data-background-image="bg.jpg" -->\n# B\n\n![remote](https://example.com/x.png)\n';
		const messages = find(check(md), /File not found/).map((i) => i.message);
		assert.deepEqual(messages, [
			'File not found: missing.png',
			'File not found: gone.jpg',
			'File not found: bg.jpg',
		]);
	});

	it('ignores data-background colors', () => {
		const md = FM + '<!-- .slide: data-background="#ff0000" -->\n# Red\n';
		assert.deepEqual(check(md), []);
	});

	it('finds unclosed and unbalanced components', () => {
		const md =
			FM +
			'<!-- @columns -->\nA\n<!-- @col -->\nB\n\n<!-- @stats -->\n- 1 | One\n<!-- @end -->\n\n<!-- @end -->\n<!-- @vs -->\n<!-- @colums -->\n<!-- @use: nope -->\n';
		const issues = check(md);
		assert.equal(find(issues, /@columns --> is not closed/).length, 1);
		assert.equal(find(issues, /@end --> without an opening/).length, 1);
		assert.equal(find(issues, /@vs --> only works inside/).length, 1);
		assert.equal(find(issues, /Unknown component "@colums"/).length, 1);
		assert.equal(find(issues, /@use: nope --> refers to a component that is not defined/).length, 1);
	});

	it('accepts custom components that are defined', () => {
		const md = FM + '<!-- @component: badge -->\n**{text}**\n<!-- @end -->\n\n<!-- @use: badge text="Hi" -->\n';
		assert.deepEqual(check(md), []);
	});

	it('warns about malformed component items', () => {
		const md =
			FM +
			'<!-- @stats -->\n- 10 things\n<!-- @end -->\n\n<!-- @comparison pros="A" cons="B" -->\n- a\n<!-- @end -->\n';
		const issues = check(md);
		assert.equal(find(issues, /@stats item "- 10 things" has no "\|"/).length, 1);
		assert.equal(find(issues, /@comparison has no <!-- @vs -->/).length, 1);
	});

	it('warns that component markers inside code blocks are expanded anyway', () => {
		const md = FM + '```markdown\n<!-- @columns -->\nx\n```\n';
		const issues = check(md);
		assert.equal(issues.length, 1);
		assert.match(issues[0].message, /inside a code block is still expanded/);
	});

	it('ignores separators and components inside code blocks', () => {
		const md = FM + '# One\n\n```js\nconst a = 1;\n\n---\n\nconst b = 2;\n```\n';
		const doc = parseDocument(write('deck.md', md));
		assert.equal(doc.slideCount, 1);
	});

	it('numbers vertical slides', () => {
		const md = FM + '# One\n\n---\n\n# Two\n\n--\n\n```playground\nlet = ;\n```\n';
		const [issue] = find(check(md), /SyntaxError/);
		assert.equal(issue.slide, '2.2');
	});

	it('reports an unclosed code fence', () => {
		const issues = check(FM + '# Hi\n\n```js\nconst a = 1;\n');
		assert.equal(find(issues, /never closed/).length, 1);
		assert.equal(find(issues, /never closed/)[0].line, 7);
	});

	it('checks step numbering per group', () => {
		const md =
			FM +
			'```playground step 1\nlet a;\n```\n\n---\n\n```playground step 3\nlet a, b;\n```\n\n---\n\n```playground step 1 other\nlet c;\n```\n';
		const issues = find(check(md), /expected step/);
		assert.equal(issues.length, 1);
		assert.match(issues[0].message, /expected step 2 here but found step 3/);
	});

	it('checks polls, theme and transition', () => {
		const md = '---\ntitle: T\ntheme: nope\ntransition: swoosh\n---\n\n```poll\n- Only\n```\n';
		const issues = check(md);
		assert.equal(find(issues, /Unknown theme "nope"/)[0].severity, 'error');
		assert.equal(find(issues, /Unknown transition "swoosh"/)[0].severity, 'warning');
		assert.equal(find(issues, /Poll has no question/).length, 1);
		assert.equal(find(issues, /needs at least 2/).length, 1);
	});
});

describe('anna verify (CLI)', () => {
	before(() => {
		fs.mkdirSync(TMP, { recursive: true });
	});

	after(() => {
		fs.rmSync(TMP, { recursive: true, force: true });
	});

	const verify = (...args) =>
		spawnSync('node', [CLI, 'verify', ...args, '--no-browser'], { encoding: 'utf-8', cwd: TMP });

	it('exits 0 for a clean deck and 1 for errors', () => {
		const good = write('good.md', FM + '# Hi\n');
		const bad = write('bad.md', FM + '![x](missing.png)\n');
		assert.equal(verify(good).status, 0);
		const result = verify(bad);
		assert.equal(result.status, 1);
		assert.match(result.stdout, /bad\.md:5 {2}slide 1 {2}\[image\] File not found: missing\.png/);
	});

	it('fails on warnings only with --strict', () => {
		const warn = write('warn.md', FM + '```poll\n- Only\n```\n');
		assert.equal(verify(warn).status, 0);
		assert.equal(verify(warn, '--strict').status, 1);
	});

	it('prints JSON with --json', () => {
		const bad = write('json.md', FM + '![x](missing.png)\n');
		const out = JSON.parse(verify(bad, '--json').stdout);
		assert.equal(out.errors, 1);
		assert.equal(out.files[0].issues[0].kind, 'image');
		assert.equal(out.files[0].issues[0].line, 5);
	});
});
