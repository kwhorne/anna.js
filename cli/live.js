/**
 * Anna.js Live Server for Real-Time Audience Interaction
 *
 * Starts a presenter + audience server powered by Express and Socket.IO.
 * The presenter sees the full presentation; the audience gets a simplified
 * view with polls, Q&A, and reactions that update in real time.
 *
 * Usage:
 *   anna live <file.md> [options]
 *
 * Options:
 *   --port, -p <number>   Port to listen on (default: 4000)
 *   --open, -o            Open browser automatically
 *   --help, -h            Show this help
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const { exec } = require('child_process');
const qrcode = require('qrcode-generator');
const { build, parseDeck } = require('./generate');

// --- Limits for audience input ---

const ID_PATTERN = /^[\w-]{1,64}$/;
const MAX_OPTION_LENGTH = 200;
const MAX_OPTIONS_PER_POLL = 50;
const MAX_QUESTION_LENGTH = 500;
const MAX_QUESTIONS_PER_QA = 200;
const MAX_POLLS = 100;
const MAX_QA_SESSIONS = 100;
const MAX_AUDIENCE_SESSIONS = 5000;
const WORKSHOP_STATUSES = new Set(['working', 'done', 'stuck']);
const REMOTE_ACTIONS = new Set(['next', 'prev', 'pause']);
const POINTER_INTERVAL = 15; // ms between laser positions from one remote

// Allowed reactions: audience view sends a name, presenter plugin sends the emoji
const REACTIONS = {
	thumbsup: '\u{1F44D}',
	clap: '\u{1F44F}',
	heart: '❤️',
	laugh: '\u{1F602}',
	think: '\u{1F914}',
	surprise: '\u{1F62E}',
	party: '\u{1F389}'
};
const REACTION_EMOJIS = new Set(Object.values(REACTIONS));

// --- Public API ---

function run(args) {
	if (args.includes('--help') || args.includes('-h') || args.length === 0) {
		console.log(`
  Anna.js Live Server

  Usage:
    anna live <input.md> [options]

  Options:
    --port, -p <number>   Port to listen on (default: 4000)
    --open, -o            Open browser automatically
    --help, -h            Show this help

  Routes:
    /           Presenter view (only from this machine)
    /audience   Audience view: polls, Q&A, reactions, and the
                playground on the current slide (workshop mode)
    /qr         QR code page for the audience URL

  The server watches the Markdown file for changes and
  rebuilds the presenter view automatically.
		`);
		process.exit(0);
	}

	const port = parsePort(args);
	const shouldOpen = args.includes('--open') || args.includes('-o');
	const inputFile = parseInputFile(args);

	if (!inputFile) {
		console.error('  Error: No input file specified');
		process.exit(1);
	}

	if (!fs.existsSync(inputFile)) {
		console.error('  Error: File not found: ' + inputFile);
		process.exit(1);
	}

	const annaRoot = path.resolve(__dirname, '..');
	const localURL = 'http://localhost:' + port;
	const lanAddress = getLanAddress();
	const audienceURL = 'http://' + lanAddress + ':' + port + '/audience';

	// Only the presenter page knows this token, so only it can change slides
	const presenterToken = crypto.randomBytes(16).toString('hex');

	// The phone remote has its own token. It is in the URL fragment, which
	// the browser never sends to the server, and the QR code with it is only
	// served to this machine (the speaker view shows it).
	const remoteToken = crypto.randomBytes(16).toString('hex');
	const remoteURL = 'http://' + lanAddress + ':' + port + '/remote#' + remoteToken;

	// --- Server-side state ---

	const state = {
		polls: new Map(),      // pollId -> { results: { option: count }, voters: Set }
		questions: new Map(),  // qaId -> [{ id, text, votes, voterIds: Set, timestamp }]
		currentSlide: { h: 0, v: 0 },
		deck: null,            // parseDeck(): interactive items per slide
		workshop: new Map(),   // playgroundId -> Map(sessionId -> status)
		audience: new Map()    // sessionId -> number of connected sockets
	};

	// Reaction aggregation buffer: { emoji: count }
	let reactionBuffer = Object.create(null);
	let reactionTimer = null;

	// --- Initial build ---

	let presenterHTML = '';

	try {
		presenterHTML = buildPresenterHTML(inputFile, port, presenterToken);
		state.deck = parseDeck(inputFile);
		console.log('  ✓ Initial build of ' + inputFile);
	} catch (e) {
		console.error('  Error during initial build: ' + e.message);
		process.exit(1);
	}

	// --- Express + Socket.IO setup ---

	const app = express();
	const httpServer = createServer(app);
	const io = new Server(httpServer);

	// Presenter view (contains the presenter token, so keep it on this machine)
	app.get('/', (req, res) => {
		if (!isLoopback(req)) {
			res.redirect('/audience');
			return;
		}
		res.type('html').send(presenterHTML);
	});

	// Audience view
	app.get('/audience', (_req, res) => {
		res.sendFile(path.join(annaRoot, 'plugin', 'live', 'audience.html'));
	});

	// Phone remote (needs the remote token, see /remote/qr)
	app.get('/remote', (_req, res) => {
		res.sendFile(path.join(annaRoot, 'plugin', 'live', 'remote.html'));
	});

	// QR code for the remote: contains the token, so only for this machine
	app.get('/remote/qr', (req, res) => {
		if (!isLoopback(req)) {
			res.status(403).type('text').send('Only on the presenter\'s machine');
			return;
		}
		res.set('Cache-Control', 'no-store');
		res.type('image/svg+xml').send(qrSVG(remoteURL));
	});

	// QR code page
	app.get('/qr', (_req, res) => {
		res.type('html').send(generateQRPage(audienceURL));
	});

	// API endpoint: current state (for audience page initial load)
	app.get('/api/state', (_req, res) => {
		const sanitized = {
			currentSlide: state.currentSlide,
			polls: {},
			questions: {}
		};

		// Serialize polls (Sets are not JSON-serializable)
		for (const [id, poll] of state.polls) {
			sanitized.polls[id] = { results: poll.results };
		}

		// Serialize questions (strip voter Sets)
		for (const [id, qList] of state.questions) {
			sanitized.questions[id] = serializeQuestions(qList);
		}

		res.json(sanitized);
	});

	// Static anna assets
	app.use('/css', express.static(path.join(annaRoot, 'css')));
	app.use('/js', express.static(path.join(annaRoot, 'js')));
	app.use('/lib', express.static(path.join(annaRoot, 'lib')));
	app.use('/plugin', express.static(path.join(annaRoot, 'plugin')));

	// Serve files relative to the Markdown file's directory (for local images, etc.)
	app.use(express.static(path.dirname(path.resolve(inputFile))));

	// --- Slide content and workshop progress ---

	function playgroundIds() {
		const ids = new Set();
		for (const slide of state.deck.slides) {
			for (const item of slide.items) {
				if (item.type === 'playground') ids.add(item.id);
			}
		}
		return ids;
	}

	/** What the audience sees for the current slide, with live results. */
	function slideContent() {
		const { h, v } = state.currentSlide;
		const slide = state.deck.slides.find((s) => s.h === h && s.v === v);
		const items = (slide ? slide.items : []).map((item) => {
			if (item.type === 'poll') {
				const poll = state.polls.get(item.id);
				return Object.assign({}, item, { results: poll ? poll.results : {} });
			}
			if (item.type === 'qa') {
				return Object.assign({}, item, { questions: serializeQuestions(state.questions.get(item.id) || []) });
			}
			return item;
		});
		return { h, v, title: state.deck.config.title || '', items };
	}

	function participants() {
		return state.audience.size;
	}

	function progressFor(playgroundId) {
		let done = 0;
		let stuck = 0;
		// Only attendees who are still here count; their status comes back
		// when they reconnect
		for (const [sessionId, status] of state.workshop.get(playgroundId) || new Map()) {
			if (!state.audience.has(sessionId)) continue;
			if (status === 'done') done++;
			else if (status === 'stuck') stuck++;
		}
		return { playgroundId, done, stuck, participants: participants() };
	}

	function sendProgress(target, ids) {
		for (const id of ids) target.emit('workshop-progress', progressFor(id));
	}

	// Private to the presenter: the presenter page and phone remotes
	const PRIVATE = ['presenter', 'remote'];

	/** Participants changed: the speaker view and the remote show the count. */
	function audienceChanged() {
		io.to(PRIVATE).emit('audience-count', { participants: participants() });
		sendProgress(io.to(PRIVATE), playgroundIds());
	}

	/** The current slide for the phone remote, with its speaker notes. */
	function remoteSlide() {
		const { h, v } = state.currentSlide;
		const slides = state.deck.slides;
		const i = slides.findIndex((s) => s.h === h && s.v === v);
		const slide = slides[i] || { title: '', notes: '', items: [] };
		const next = i >= 0 ? slides[i + 1] : null;
		return {
			h,
			v,
			index: i + 1,
			total: slides.length,
			title: slide.title,
			notes: slide.notes,
			next: next ? { title: next.title } : null,
			playgrounds: slide.items
				.filter((item) => item.type === 'playground')
				.map((item) => ({ id: item.id, lang: item.lang, step: item.step || null }))
		};
	}

	// Presenter pages connected (the remote says when none is open)
	const presenterSockets = new Set();

	function remoteStatus() {
		io.to('remote').emit('remote-status', { presenter: presenterSockets.size > 0 });
	}

	// --- Socket.IO event handlers ---

	io.on('connection', (socket) => {

		// Audience input is untrusted: validate it, and never let one bad
		// message take the whole server down.
		function on(event, handler) {
			socket.on(event, (data) => {
				if (!data || typeof data !== 'object') return;
				try {
					handler(data);
				} catch (e) {
					console.error('  Error handling ' + event + ': ' + e.message);
				}
			});
		}

		// Send current state on connect
		socket.emit('slide-changed', state.currentSlide);
		socket.emit('slide-content', slideContent());

		// --- Presenter: receives workshop progress ---
		on('presenter-hello', (data) => {
			if (data.token !== presenterToken) return;
			socket.join('presenter');
			presenterSockets.add(socket.id);
			remoteStatus();
			// Everything the speaker view needs after a (re)load
			socket.emit('audience-count', { participants: participants() });
			sendProgress(socket, playgroundIds());
			for (const [qaId, qList] of state.questions) {
				socket.emit('qa-questions', { qaId, questions: serializeQuestions(qList) });
			}
		});

		// --- Audience: counted as a participant while connected ---
		on('audience-hello', (data) => {
			if (!isId(data.sessionId) || socket.data.sessionId) return;
			const known = state.audience.has(data.sessionId);
			if (!known && state.audience.size >= MAX_AUDIENCE_SESSIONS) return;
			socket.data.sessionId = data.sessionId;
			state.audience.set(data.sessionId, (state.audience.get(data.sessionId) || 0) + 1);
			if (!known) audienceChanged();
		});

		// --- Phone remote ---
		on('remote-hello', (data) => {
			if (data.token !== remoteToken) {
				socket.emit('remote-denied');
				return;
			}
			socket.data.remote = true;
			socket.join('remote');
			socket.emit('remote-slide', remoteSlide());
			socket.emit('remote-status', { presenter: presenterSockets.size > 0 });
			socket.emit('audience-count', { participants: participants() });
			sendProgress(socket, playgroundIds());
			for (const [qaId, qList] of state.questions) {
				socket.emit('qa-questions', { qaId, questions: serializeQuestions(qList) });
			}
		});

		on('remote-command', (data) => {
			if (!socket.data.remote || !REMOTE_ACTIONS.has(data.action)) return;
			io.to('presenter').emit('remote-command', { action: data.action });
		});

		// Laser pointer: x and y from 0 to 1 on the slide, or hide
		on('remote-pointer', (data) => {
			if (!socket.data.remote) return;
			if (data.hide === true) {
				io.to('presenter').emit('pointer', { hide: true });
				return;
			}
			if (!isUnit(data.x) || !isUnit(data.y)) return;
			const now = Date.now();
			if (now - (socket.data.lastPointer || 0) < POINTER_INTERVAL) return;
			socket.data.lastPointer = now;
			io.to('presenter').emit('pointer', { x: data.x, y: data.y });
		});

		socket.on('disconnect', () => {
			if (presenterSockets.delete(socket.id)) remoteStatus();
		});

		socket.on('disconnect', () => {
			const id = socket.data.sessionId;
			if (!id || !state.audience.has(id)) return;
			const left = state.audience.get(id) - 1;
			if (left > 0) {
				state.audience.set(id, left);
			} else {
				state.audience.delete(id);
				audienceChanged();
			}
		});

		// --- Workshop: done / stuck on a playground ---
		on('workshop-status', (data) => {
			const { playgroundId, status, sessionId } = data;
			if (!isId(playgroundId) || !isId(sessionId) || !WORKSHOP_STATUSES.has(status)) return;
			if (!playgroundIds().has(playgroundId)) return;

			let statuses = state.workshop.get(playgroundId);
			if (!statuses) {
				statuses = new Map();
				state.workshop.set(playgroundId, statuses);
			}
			if (!statuses.has(sessionId) && statuses.size >= MAX_AUDIENCE_SESSIONS) return;
			if (status === 'working') statuses.delete(sessionId);
			else statuses.set(sessionId, status);

			io.to(PRIVATE).emit('workshop-progress', progressFor(playgroundId));
		});

		// --- Poll vote ---
		on('poll-vote', (data) => {
			const { pollId, option, sessionId } = data;
			if (!isId(pollId) || !isText(option, MAX_OPTION_LENGTH) || !isId(sessionId)) return;

			let poll = state.polls.get(pollId);
			if (!poll) {
				if (state.polls.size >= MAX_POLLS) return;
				poll = { results: Object.create(null), voters: new Set() };
				state.polls.set(pollId, poll);
			}

			// One vote per session per poll
			if (poll.voters.has(sessionId)) return;
			if (!(option in poll.results) && Object.keys(poll.results).length >= MAX_OPTIONS_PER_POLL) return;

			poll.voters.add(sessionId);
			poll.results[option] = (poll.results[option] || 0) + 1;

			io.emit('poll-results', {
				pollId: pollId,
				results: poll.results
			});
		});

		// --- Q&A question ---
		on('qa-question', (data) => {
			const { qaId, sessionId } = data;
			const text = typeof data.text === 'string' ? data.text.trim() : '';
			if (!isId(qaId) || !isText(text, MAX_QUESTION_LENGTH) || !isId(sessionId)) return;

			let qList = state.questions.get(qaId);
			if (!qList) {
				if (state.questions.size >= MAX_QA_SESSIONS) return;
				qList = [];
				state.questions.set(qaId, qList);
			}
			if (qList.length >= MAX_QUESTIONS_PER_QA) return;

			qList.push({
				id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
				text: text,
				votes: 0,
				voterIds: new Set(),
				timestamp: Date.now()
			});

			io.emit('qa-questions', {
				qaId: qaId,
				questions: serializeQuestions(qList)
			});
		});

		// --- Q&A upvote ---
		on('qa-upvote', (data) => {
			const { qaId, questionId, sessionId } = data;
			if (!isId(qaId) || !isId(questionId) || !isId(sessionId)) return;

			const qList = state.questions.get(qaId);
			if (!qList) return;

			const question = qList.find(function(q) { return q.id === questionId; });
			if (!question) return;

			// One upvote per session per question
			if (question.voterIds.has(sessionId)) return;

			question.voterIds.add(sessionId);
			question.votes++;

			io.emit('qa-questions', {
				qaId: qaId,
				questions: serializeQuestions(qList)
			});
		});

		// --- Reaction ---
		on('reaction', (data) => {
			const emoji = typeof data.type === 'string' && Object.hasOwn(REACTIONS, data.type)
				? REACTIONS[data.type]
				: data.emoji;
			if (!REACTION_EMOJIS.has(emoji)) return;

			reactionBuffer[emoji] = (reactionBuffer[emoji] || 0) + 1;

			// Aggregate reactions in a 500ms window
			if (!reactionTimer) {
				reactionTimer = setTimeout(function() {
					io.emit('reaction-burst', reactionBuffer);
					reactionBuffer = Object.create(null);
					reactionTimer = null;
				}, 500);
			}
		});

		// --- Slide changed (from presenter only) ---
		on('slide-changed', (data) => {
			if (data.token !== presenterToken) return;
			if (Number.isInteger(data.h) && Number.isInteger(data.v)) {
				state.currentSlide = { h: data.h, v: data.v };
				socket.broadcast.emit('slide-changed', state.currentSlide);
				socket.broadcast.emit('slide-content', slideContent());
				io.to('remote').emit('remote-slide', remoteSlide());
			}
		});
	});

	// --- Start server ---

	httpServer.listen(port, () => {
		console.log('\n  Anna.js Live Server\n');
		console.log('  ✓ Presenter:  ' + localURL);
		console.log('  ✓ Audience:   ' + audienceURL);
		console.log('  ✓ QR Code:    ' + localURL + '/qr');
		console.log('  ✓ Remote:     speaker view (S) → 📱 Remote, or ' + localURL + '/remote/qr on this machine');
		console.log('  ✓ Watching ' + inputFile + ' for changes\n');
		console.log('  Share the audience URL with your audience!\n');

		if (shouldOpen) {
			exec('open ' + localURL);
		}
	});

	httpServer.on('error', (err) => {
		if (err.code === 'EADDRINUSE') {
			console.error('  Error: Port ' + port + ' is already in use');
		} else {
			console.error('  Error: ' + err.message);
		}
		process.exit(1);
	});

	// --- Watch for changes ---

	let debounceTimer;
	fs.watch(inputFile, () => {
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			try {
				presenterHTML = buildPresenterHTML(inputFile, port, presenterToken);
				state.deck = parseDeck(inputFile);
				// IDs come from the content, so votes and progress survive the
				// rebuild; the audience gets the (possibly fixed) code right away
				io.emit('slide-content', slideContent());
				io.to('remote').emit('remote-slide', remoteSlide());
				console.log('  ✓ Rebuilt ' + inputFile);
			} catch (e) {
				console.error('  Error: ' + e.message);
			}
		}, 150);
	});

	// --- Graceful shutdown ---

	process.on('SIGINT', () => {
		console.log('\n  Shutting down...');
		if (reactionTimer) clearTimeout(reactionTimer);
		io.close();
		httpServer.close();
		process.exit(0);
	});
}

// --- Helpers ---

/**
 * Build the presenter HTML from markdown with the live plugin injected.
 */
function buildPresenterHTML(inputFile, port, token) {
	let html = build(inputFile, { annaRoot: '.' });

	// Inject live plugin CSS and JS before </head>. A deck with polls or
	// Q&A already includes the plugin: loading it twice would make two
	// presenters, each running every remote command.
	const hasPlugin = /plugin\/live\/live\.js/.test(html);
	const liveAssets = (hasPlugin ? '' : '\t\t<link rel="stylesheet" href="/plugin/live/live.css">\n')
		+ '\t\t<script src="/socket.io/socket.io.js"></script>\n'
		+ (hasPlugin ? '' : '\t\t<script src="/plugin/live/live.js"></script>\n');

	if (html.includes('</head>')) {
		html = html.replace('</head>', liveAssets + '\t</head>');
	}

	// Inject live config into Anna.initialize() call
	const liveConfig = 'live: { url: \'http://localhost:' + port + '\', mode: \'presenter\', token: \'' + token + '\', remoteQR: \'/remote/qr\' },\n\t\t\t\t';
	html = html.replace('Anna.initialize({', 'Anna.initialize({\n\t\t\t\t' + liveConfig);

	return html;
}

/**
 * Serialize a questions array, stripping the voterIds Set for JSON output.
 */
function serializeQuestions(questions) {
	return questions.map(function(q) {
		return { id: q.id, text: q.text, votes: q.votes, timestamp: q.timestamp };
	});
}

function isId(value) {
	return typeof value === 'string' && ID_PATTERN.test(value);
}

function isText(value, maxLength) {
	return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

function isUnit(value) {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isLoopback(req) {
	const addr = req.socket.remoteAddress || '';
	return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/**
 * Find this machine's LAN IPv4 address so phones on the same network can
 * reach the audience view. Falls back to localhost when offline.
 */
function getLanAddress() {
	for (const addresses of Object.values(os.networkInterfaces())) {
		for (const addr of addresses || []) {
			if (addr.family === 'IPv4' && !addr.internal) {
				return addr.address;
			}
		}
	}
	return 'localhost';
}

/**
 * The QR code as inline SVG, made locally: the page works on a network
 * without internet, and the audience URL is not sent to a third party.
 */
function qrSVG(text) {
	const qr = qrcode(0, 'M');
	qr.addData(text);
	qr.make();
	const size = qr.getModuleCount();
	const quiet = 4;
	let d = '';
	for (let row = 0; row < size; row++) {
		for (let col = 0; col < size; col++) {
			if (qr.isDark(row, col)) d += 'M' + (col + quiet) + ' ' + (row + quiet) + 'h1v1h-1z';
		}
	}
	const box = size + quiet * 2;
	return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + box + ' ' + box + '"'
		+ ' role="img" aria-label="QR code for ' + escapeHTML(text) + '" shape-rendering="crispEdges">'
		+ '<path fill="#000" d="' + d + '"/></svg>';
}

function escapeHTML(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Generate the QR code page for the audience URL.
 */
function generateQRPage(audienceURL) {

	return '<!doctype html>\n'
		+ '<html>\n'
		+ '\t<head>\n'
		+ '\t\t<meta charset="utf-8">\n'
		+ '\t\t<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
		+ '\t\t<title>Anna.js Live — Join</title>\n'
		+ '\t\t<style>\n'
		+ '\t\t\t* { margin: 0; padding: 0; box-sizing: border-box; }\n'
		+ '\t\t\tbody {\n'
		+ '\t\t\t\tmin-height: 100vh;\n'
		+ '\t\t\t\tdisplay: flex; flex-direction: column;\n'
		+ '\t\t\t\talign-items: center; justify-content: center;\n'
		+ '\t\t\t\tbackground: #1c1e20;\n'
		+ '\t\t\t\tcolor: #eee;\n'
		+ '\t\t\t\tfont-family: "Source Sans Pro", Helvetica, sans-serif;\n'
		+ '\t\t\t}\n'
		+ '\t\t\th1 { font-size: 2em; margin-bottom: 8px; }\n'
		+ '\t\t\tp { color: #999; margin-bottom: 32px; font-size: 1.1em; }\n'
		+ '\t\t\tsvg { width: min(300px, 80vw); height: auto; border-radius: 12px; background: #fff; }\n'
		+ '\t\t\t.url {\n'
		+ '\t\t\t\tmargin-top: 24px;\n'
		+ '\t\t\t\tpadding: 12px 24px;\n'
		+ '\t\t\t\tbackground: rgba(255,255,255,0.08);\n'
		+ '\t\t\t\tborder-radius: 8px;\n'
		+ '\t\t\t\tfont-family: monospace;\n'
		+ '\t\t\t\tfont-size: 1.1em;\n'
		+ '\t\t\t\tcolor: #42affa;\n'
		+ '\t\t\t}\n'
		+ '\t\t</style>\n'
		+ '\t</head>\n'
		+ '\t<body>\n'
		+ '\t\t<h1>Join the Presentation</h1>\n'
		+ '\t\t<p>Scan the QR code or visit the URL below</p>\n'
		+ '\t\t' + qrSVG(audienceURL) + '\n'
		+ '\t\t<div class="url">' + escapeHTML(audienceURL) + '</div>\n'
		+ '\t</body>\n'
		+ '</html>\n';
}

/**
 * Parse the input .md file from args, skipping flags and their values.
 */
function parseInputFile(args) {
	const skipNext = new Set();
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--port' || args[i] === '-p') {
			skipNext.add(i);
			skipNext.add(i + 1);
		}
	}

	for (let i = 0; i < args.length; i++) {
		if (!skipNext.has(i) && !args[i].startsWith('-')) {
			return args[i];
		}
	}
	return null;
}

/**
 * Parse --port / -p from args, defaulting to 4000.
 */
function parsePort(args) {
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--port' || args[i] === '-p') {
			const val = parseInt(args[i + 1], 10);
			if (isNaN(val) || val < 1 || val > 65535) {
				console.error('  Error: Invalid port: ' + args[i + 1]);
				process.exit(1);
			}
			return val;
		}
	}
	return 4000;
}

// --- Exports ---

module.exports = { run };
