const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const CLI = path.join(__dirname, '..', 'cli', 'anna.js');
const PORT = 40000 + Math.floor(Math.random() * 20000);
const URL = 'http://localhost:' + PORT;

function connect() {
	return new Promise((resolve, reject) => {
		const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 2000 });
		socket.once('connect', () => resolve(socket));
		socket.once('connect_error', reject);
	});
}

function nextEvent(socket, event, timeout = 1000) {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), timeout);
		socket.once(event, (data) => {
			clearTimeout(timer);
			resolve(data);
		});
	});
}

describe('anna live', { timeout: 15000 }, () => {
	let dir;
	let server;

	before(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anna-live-'));
		const md = path.join(dir, 'slides.md');
		fs.writeFileSync(md, '---\ntitle: Live\n---\n# Hello\n', 'utf-8');

		server = spawn('node', [CLI, 'live', md, '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
		await new Promise((resolve, reject) => {
			server.stdout.on('data', (chunk) => {
				if (chunk.toString().includes('Presenter:')) resolve();
			});
			server.once('exit', (code) => reject(new Error('live server exited with ' + code)));
		});
	});

	after(() => {
		server.kill();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('audience view connects to the same origin, not localhost', async () => {
		const html = await (await fetch(URL + '/audience')).text();
		assert.match(html, /<script src="\/plugin\/live\/audience\.js"><\/script>/);
		const js = await (await fetch(URL + '/plugin/live/audience.js')).text();
		assert.match(js, /io\(\)/);
		assert.doesNotMatch(js, /io\("http:\/\/localhost/);
	});

	it('survives malicious and malformed messages', async () => {
		const socket = await connect();
		socket.emit('poll-vote', { pollId: '__proto__', option: 'x', sessionId: 'a' });
		socket.emit('poll-vote', { pollId: 'p1', option: '__proto__', sessionId: 'a' });
		socket.emit('qa-question', { qaId: 'constructor', text: 'hi', sessionId: 'a' });
		socket.emit('qa-question', { qaId: '"><img src=x onerror=alert(1)>', text: 'hi', sessionId: 'a' });
		socket.emit('qa-upvote', { qaId: 'toString', questionId: 'x', sessionId: 'a' });
		socket.emit('reaction', { type: '__proto__' });
		socket.emit('poll-vote', null);
		socket.emit('poll-vote', 'nope');
		await new Promise((r) => setTimeout(r, 200));
		socket.close();

		const res = await fetch(URL + '/api/state');
		assert.equal(res.status, 200);
		const state = await res.json();
		assert.deepEqual(Object.keys(state.questions), ['constructor']);
	});

	it('counts one poll vote per session', async () => {
		const socket = await connect();
		const first = nextEvent(socket, 'poll-results');
		socket.emit('poll-vote', { pollId: 'favorite', option: 'Vue', sessionId: 's1' });
		assert.deepEqual((await first).results, { Vue: 1 });

		const second = nextEvent(socket, 'poll-results', 300);
		socket.emit('poll-vote', { pollId: 'favorite', option: 'React', sessionId: 's1' });
		assert.equal(await second, null);
		socket.close();
	});

	it('aggregates reactions by emoji', async () => {
		const socket = await connect();
		const burst = nextEvent(socket, 'reaction-burst');
		socket.emit('reaction', { type: 'clap' });
		socket.emit('reaction', { type: 'clap' });
		socket.emit('reaction', { emoji: '\u{1F44F}' });
		assert.deepEqual({ ...(await burst) }, { '\u{1F44F}': 3 });
		socket.close();
	});

	it('ignores slide changes without the presenter token', async () => {
		const audience = await connect();
		const attacker = await connect();
		const changed = nextEvent(audience, 'slide-changed', 300);
		attacker.emit('slide-changed', { h: 5, v: 0 });
		assert.equal(await changed, null);
		audience.close();
		attacker.close();
	});
});

describe('anna live workshop mode', { timeout: 15000 }, () => {
	const WPORT = PORT + 1;
	const WURL = 'http://localhost:' + WPORT;
	let dir;
	let server;
	let token;

	const connectTo = () =>
		new Promise((resolve, reject) => {
			const socket = io(WURL, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 2000 });
			socket.once('connect', () => resolve(socket));
			socket.once('connect_error', reject);
		});

	// Connect and catch the slide-content sent right away
	const connectWithContent = () =>
		new Promise((resolve, reject) => {
			const socket = io(WURL, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 2000 });
			socket.once('slide-content', (content) => resolve({ socket, content }));
			socket.once('connect_error', reject);
		});

	async function presenter() {
		const socket = await connectTo();
		const first = nextEvent(socket, 'workshop-progress', 1000);
		socket.emit('presenter-hello', { token });
		await first;
		return socket;
	}

	before(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anna-workshop-'));
		const md = path.join(dir, 'slides.md');
		fs.writeFileSync(
			md,
			'---\ntitle: Workshop\n---\n\n```poll Pick one\n- A\n- B\n```\n\n---\n\n## Exercise <1>\n\n```playground\nlet x = 1;\n\nconsole.log(x);\n```\n\nNote:\nSecret note for the presenter\n',
			'utf-8',
		);
		server = spawn('node', [CLI, 'live', md, '--port', String(WPORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
		await new Promise((resolve, reject) => {
			server.stdout.on('data', (chunk) => {
				if (chunk.toString().includes('Presenter:')) resolve();
			});
			server.once('exit', (code) => reject(new Error('live server exited with ' + code)));
		});
		const html = await (await fetch(WURL + '/')).text();
		token = html.match(/token: '([0-9a-f]+)'/)[1];
	});

	after(() => {
		server.kill();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('sends the interactive items of the current slide on connect', async () => {
		const { socket, content } = await connectWithContent();
		assert.equal(content.title, 'Workshop');
		assert.deepEqual(content.items.map((i) => i.type), ['poll']);
		assert.equal(content.items[0].question, 'Pick one');
		assert.deepEqual(content.items[0].options, ['A', 'B']);
		assert.deepEqual(content.items[0].results, {});
		socket.close();
	});

	it('loads the live plugin once, also in a deck with polls', async () => {
		const html = await (await fetch(WURL + '/')).text();
		assert.equal(html.match(/plugin\/live\/live\.js/g).length, 1);
		assert.equal(html.match(/plugin\/live\/live\.css/g).length, 1);
		assert.equal(html.match(/socket\.io\/socket\.io\.js/g).length, 1);
	});

	it('uses the same IDs as the presenter HTML', async () => {
		const html = await (await fetch(WURL + '/')).text();
		const { socket, content } = await connectWithContent();
		assert.match(html, new RegExp('data-poll-id="' + content.items[0].id + '"'));
		socket.close();
	});

	it('sends the playground code when the presenter moves to it', async () => {
		const p = await presenter();
		const { socket: audience } = await connectWithContent();
		const next = nextEvent(audience, 'slide-content');
		p.emit('slide-changed', { h: 1, v: 0, token });
		const content = await next;
		assert.equal(content.items[0].type, 'playground');
		assert.equal(content.items[0].code, 'let x = 1;\n\nconsole.log(x);');
		p.emit('slide-changed', { h: 0, v: 0, token });
		p.close();
		audience.close();
	});

	it('reports done and stuck to the presenter, counting only connected attendees', async () => {
		const p = await presenter();
		const html = await (await fetch(WURL + '/')).text();
		const pgId = html.match(/data-playground-id="([\w-]+)"/)[1];

		const a1 = await connectTo();
		const a2 = await connectTo();
		a1.emit('audience-hello', { sessionId: 'att-1' });
		a2.emit('audience-hello', { sessionId: 'att-2' });
		await new Promise((r) => setTimeout(r, 200));

		let progress = nextEvent(p, 'workshop-progress');
		a1.emit('workshop-status', { playgroundId: pgId, status: 'done', sessionId: 'att-1' });
		assert.deepEqual(await progress, { playgroundId: pgId, done: 1, stuck: 0, participants: 2 });

		progress = nextEvent(p, 'workshop-progress');
		a2.emit('workshop-status', { playgroundId: pgId, status: 'stuck', sessionId: 'att-2' });
		assert.deepEqual(await progress, { playgroundId: pgId, done: 1, stuck: 1, participants: 2 });

		progress = nextEvent(p, 'workshop-progress');
		a2.close();
		assert.deepEqual(await progress, { playgroundId: pgId, done: 1, stuck: 0, participants: 1 });

		progress = nextEvent(p, 'workshop-progress');
		a1.emit('workshop-status', { playgroundId: pgId, status: 'working', sessionId: 'att-1' });
		assert.deepEqual(await progress, { playgroundId: pgId, done: 0, stuck: 0, participants: 1 });

		a1.close();
		p.close();
	});

	it('gives the speaker view the attendee count and earlier questions', async () => {
		const a = await connectTo();
		a.emit('qa-question', { qaId: 'qa-speaker', text: 'Asked before the reload', sessionId: 'att-5' });
		await new Promise((r) => setTimeout(r, 200));

		// A (re)loaded presenter page gets the count and the questions so far
		const p = await connectTo();
		const count = nextEvent(p, 'audience-count');
		const questions = nextEvent(p, 'qa-questions');
		p.emit('presenter-hello', { token });
		const before = (await count).participants;
		assert.equal(typeof before, 'number');
		const q = await questions;
		assert.equal(q.qaId, 'qa-speaker');
		assert.equal(q.questions[0].text, 'Asked before the reload');
		assert.equal(q.questions[0].voterIds, undefined);

		let next = nextEvent(p, 'audience-count');
		a.emit('audience-hello', { sessionId: 'att-5' });
		assert.deepEqual(await next, { participants: before + 1 });

		next = nextEvent(p, 'audience-count');
		a.close();
		assert.deepEqual(await next, { participants: before });
		p.close();
	});

	it('ignores invalid workshop messages', async () => {
		const p = await presenter();
		const a = await connectTo();
		a.emit('audience-hello', { sessionId: 'att-3' });
		await new Promise((r) => setTimeout(r, 200));
		const progress = nextEvent(p, 'workshop-progress', 400);
		a.emit('workshop-status', { playgroundId: 'pg-unknown', status: 'done', sessionId: 'att-3' });
		a.emit('workshop-status', { playgroundId: '__proto__', status: 'done', sessionId: 'att-3' });
		a.emit('workshop-status', { playgroundId: 'pg-x', status: 'hacked', sessionId: 'att-3' });
		a.emit('workshop-status', null);
		assert.equal(await progress, null);
		a.close();
		p.close();
	});

	it('only sends progress to the real presenter', async () => {
		const html = await (await fetch(WURL + '/')).text();
		const pgId = html.match(/data-playground-id="([\w-]+)"/)[1];
		const spy = await connectTo();
		spy.emit('presenter-hello', { token: 'wrong' });
		const a = await connectTo();
		a.emit('audience-hello', { sessionId: 'att-4' });
		const leaked = nextEvent(spy, 'workshop-progress', 400);
		a.emit('workshop-status', { playgroundId: pgId, status: 'done', sessionId: 'att-4' });
		assert.equal(await leaked, null);
		const leakedCount = nextEvent(spy, 'audience-count', 400);
		a.close();
		assert.equal(await leakedCount, null);
		spy.close();
	});
	describe('phone remote', () => {
		let remoteToken;

		before(async () => {
			const svg = await (await fetch(WURL + '/remote/qr')).text();
			remoteToken = svg.match(/\/remote#([0-9a-f]+)/)[1];
		});

		async function remote() {
			const socket = await connectTo();
			const slide = nextEvent(socket, 'remote-slide');
			const status = nextEvent(socket, 'remote-status');
			socket.emit('remote-hello', { token: remoteToken });
			return { socket, slide: await slide, status: await status };
		}

		it('serves the remote page, and its QR code only on this machine', async () => {
			const page = await fetch(WURL + '/remote');
			assert.equal(page.status, 200);
			assert.match(await page.text(), /remote\.js/);
			assert.notEqual(remoteToken, token);

			const qr = await fetch(WURL + '/remote/qr');
			assert.equal(qr.headers.get('content-type').split(';')[0], 'image/svg+xml');

			const lan = Object.values(os.networkInterfaces()).flat()
				.find((a) => a && a.family === 'IPv4' && !a.internal);
			if (lan) {
				const res = await fetch('http://' + lan.address + ':' + WPORT + '/remote/qr');
				assert.equal(res.status, 403);
				assert.doesNotMatch(await res.text(), /remote#/);
			}
		});

		it('refuses a wrong token, and commands without one', async () => {
			const p = await presenter();
			const spy = await connectTo();
			const denied = nextEvent(spy, 'remote-denied');
			spy.emit('remote-hello', { token: token });
			assert.notEqual(await denied, null);

			const leaked = nextEvent(spy, 'remote-slide', 300);
			const moved = nextEvent(p, 'remote-command', 400);
			spy.emit('remote-command', { action: 'next' });
			assert.equal(await moved, null);
			assert.equal(await leaked, null);
			spy.close();
			p.close();
		});

		it('sends the slide with its notes, and relays commands to the presenter only', async () => {
			const p = await presenter();
			const { socket: r, slide } = await remote();
			assert.equal(slide.index, 1);
			assert.equal(slide.total, 2);
			assert.equal(slide.next.title, 'Exercise <1>');

			const audience = await connectTo();
			let command = nextEvent(p, 'remote-command');
			const audienceGot = nextEvent(audience, 'remote-command', 400);
			r.emit('remote-command', { action: 'next' });
			assert.deepEqual(await command, { action: 'next' });
			assert.equal(await audienceGot, null);

			command = nextEvent(p, 'remote-command', 400);
			r.emit('remote-command', { action: 'eval' });
			r.emit('remote-command', { action: '__proto__' });
			assert.equal(await command, null);

			// The presenter moves: the remote gets the notes, the audience does not
			const next = nextEvent(r, 'remote-slide');
			const content = nextEvent(audience, 'slide-content');
			p.emit('slide-changed', { h: 1, v: 0, token });
			const s2 = await next;
			assert.equal(s2.index, 2);
			assert.equal(s2.title, 'Exercise <1>');
			assert.match(s2.notes, /Secret note for the presenter/);
			assert.equal(s2.next, null);
			assert.equal(s2.playgrounds.length, 1);
			assert.doesNotMatch(JSON.stringify(await content), /Secret note/);

			p.emit('slide-changed', { h: 0, v: 0, token });
			r.close();
			audience.close();
			p.close();
		});

		it('relays laser positions from the remote to the presenter only', async () => {
			const p = await presenter();
			const { socket: r } = await remote();
			const audience = await connectTo();

			let pointer = nextEvent(p, 'pointer');
			const audienceGot = nextEvent(audience, 'pointer', 400);
			r.emit('remote-pointer', { x: 0.25, y: 0.75 });
			assert.deepEqual(await pointer, { x: 0.25, y: 0.75 });
			assert.equal(await audienceGot, null);

			pointer = nextEvent(p, 'pointer');
			r.emit('remote-pointer', { hide: true });
			assert.deepEqual(await pointer, { hide: true });

			// Out of range, not numbers, extra fields only
			await new Promise((resolve) => setTimeout(resolve, 30));
			pointer = nextEvent(p, 'pointer', 400);
			r.emit('remote-pointer', { x: 1.5, y: 0.5 });
			r.emit('remote-pointer', { x: -0.1, y: 0.5 });
			r.emit('remote-pointer', { x: '0.5', y: 0.5 });
			r.emit('remote-pointer', { x: null, y: 0.5 });
			r.emit('remote-pointer', { hide: 'yes' });
			assert.equal(await pointer, null);

			// Not from a remote
			pointer = nextEvent(p, 'pointer', 400);
			audience.emit('remote-pointer', { x: 0.5, y: 0.5 });
			audience.emit('remote-pointer', { hide: true });
			assert.equal(await pointer, null);

			r.close();
			audience.close();
			p.close();
		});

		it('tells the remote whether the presentation is open', async () => {
			const { socket: r, status: initial } = await remote();
			assert.deepEqual(initial, { presenter: false });
			const p = await connectTo();
			let status = nextEvent(r, 'remote-status');
			p.emit('presenter-hello', { token });
			assert.deepEqual(await status, { presenter: true });
			status = nextEvent(r, 'remote-status');
			p.close();
			assert.deepEqual(await status, { presenter: false });
			r.close();
		});
	});
});
