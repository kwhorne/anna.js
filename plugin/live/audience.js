/**
 * Anna.js Live — audience view
 *
 * Shows what is interactive on the presenter's current slide: polls, Q&A,
 * and (workshop mode) the slide's playground, which attendees can edit and
 * run. "Done" and "I'm stuck" are sent to the presenter as progress.
 *
 * Code edits and statuses are kept per browser tab (sessionStorage), so
 * nothing is lost when the presenter moves on and comes back.
 */
(function () {
	'use strict';

	var STATUS = { WORKING: 'working', DONE: 'done', STUCK: 'stuck' };
	var MULTI_TABS = { JS: 'js', HTML: 'html', CSS: 'css' };
	var REACTIONS = {
		thumbsup: '👍', clap: '👏', heart: '❤️',
		laugh: '😂', think: '🤔', surprise: '😮'
	};

	var store = window.sessionStorage;
	var sessionId = store.getItem('anna-session-id');
	if (!sessionId) {
		sessionId = 'aud-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
		store.setItem('anna-session-id', sessionId);
	}

	var socket = io();
	var content = document.getElementById('interactive-content');
	var indicator = document.getElementById('slide-indicator');
	var connDot = document.getElementById('conn-dot');
	var connText = document.getElementById('conn-text');
	var titleEl = document.getElementById('deck-title');

	var shownKey = null;     // which items are on screen
	var shownItems = [];

	// --- Connection ---

	socket.on('connect', function () {
		connDot.classList.add('connected');
		connText.textContent = 'Connected';
		socket.emit('audience-hello', { sessionId: sessionId });
		// The server may have restarted: tell it again where we are
		shownItems.forEach(function (item) {
			if (item.type === 'playground') {
				var status = getStatus(item.id);
				if (status !== STATUS.WORKING) sendStatus(item.id, status);
			}
		});
	});

	socket.on('disconnect', function () {
		connDot.classList.remove('connected');
		connText.textContent = 'Reconnecting…';
	});

	// --- Slide content ---

	socket.on('slide-content', function (data) {
		if (!data || !Array.isArray(data.items)) return;
		if (data.title) {
			titleEl.textContent = data.title;
			document.title = data.title;
		}
		indicator.textContent = 'Slide ' + (data.h + 1) + (data.v > 0 ? '.' + (data.v + 1) : '');

		var key = data.items.map(function (i) { return i.type + ':' + i.id; }).join('|');
		if (key !== shownKey) {
			shownKey = key;
			shownItems = data.items;
			render(data.items);
		}
		// Results may have changed while we were elsewhere
		data.items.forEach(function (item) {
			if (item.type === 'poll') updatePoll(item.id, item.results || {});
			if (item.type === 'qa') updateQA(item.id, item.questions || []);
		});
	});

	function render(items) {
		content.textContent = '';
		if (items.length === 0) {
			content.appendChild(emptyState('👀', 'Follow along on the main screen.'));
			return;
		}
		items.forEach(function (item) {
			if (item.type === 'poll') content.appendChild(renderPoll(item));
			else if (item.type === 'qa') content.appendChild(renderQA(item));
			else if (item.type === 'playground') content.appendChild(renderPlayground(item));
		});
	}

	// --- Polls ---

	function renderPoll(item) {
		var section = el('section', 'audience-item audience-poll');
		section.setAttribute('data-poll-id', item.id);
		section.appendChild(el('h2', null, item.question || 'Poll'));
		var chosen = store.getItem('anna-voted-' + item.id);

		item.options.forEach(function (option) {
			var btn = el('button', 'poll-option');
			btn.setAttribute('data-option', option);
			var label = el('span', 'poll-option-label');
			label.appendChild(el('span', null, option));
			label.appendChild(el('span', 'poll-option-count', ''));
			btn.appendChild(label);
			var bar = el('div', 'poll-result-bar');
			bar.appendChild(el('div', 'poll-result-fill'));
			btn.appendChild(bar);
			if (chosen !== null) btn.disabled = true;
			if (chosen === option) btn.classList.add('chosen');
			btn.addEventListener('click', function () {
				if (store.getItem('anna-voted-' + item.id) !== null) return;
				store.setItem('anna-voted-' + item.id, option);
				socket.emit('poll-vote', { pollId: item.id, option: option, sessionId: sessionId });
				section.querySelectorAll('.poll-option').forEach(function (b) { b.disabled = true; });
				btn.classList.add('chosen');
			});
			section.appendChild(btn);
		});
		return section;
	}

	function updatePoll(pollId, results) {
		var section = findItem('poll', pollId);
		if (!section) return;
		var total = 0;
		for (var k in results) total += results[k];
		section.querySelectorAll('.poll-option').forEach(function (btn) {
			var count = results[btn.getAttribute('data-option')] || 0;
			var pct = total > 0 ? Math.round(count / total * 100) : 0;
			btn.querySelector('.poll-result-fill').style.width = pct + '%';
			btn.querySelector('.poll-option-count').textContent = total > 0 ? count + ' · ' + pct + '%' : '';
		});
	}

	socket.on('poll-results', function (data) {
		if (data && data.pollId) updatePoll(data.pollId, data.results || {});
	});

	// --- Q&A ---

	function renderQA(item) {
		var section = el('section', 'audience-item audience-qa');
		section.setAttribute('data-qa-id', item.id);
		section.appendChild(el('h2', null, item.label || 'Questions'));

		var row = el('div', 'qa-input-row');
		var input = el('input', 'qa-input');
		input.type = 'text';
		input.maxLength = 280;
		input.placeholder = 'Ask a question…';
		var submit = el('button', 'qa-submit', 'Ask');
		function send() {
			var text = input.value.trim();
			if (!text) return;
			socket.emit('qa-question', { qaId: item.id, text: text, sessionId: sessionId });
			input.value = '';
		}
		input.addEventListener('keydown', function (e) { if (e.key === 'Enter') send(); });
		submit.addEventListener('click', send);
		row.appendChild(input);
		row.appendChild(submit);
		section.appendChild(row);
		section.appendChild(el('div', 'qa-list'));
		return section;
	}

	function updateQA(qaId, questions) {
		var section = findItem('qa', qaId);
		if (!section) return;
		var list = section.querySelector('.qa-list');
		list.textContent = '';
		questions.slice().sort(function (a, b) { return b.votes - a.votes; }).forEach(function (q) {
			var row = el('div', 'qa-question');
			var key = 'anna-upvoted-' + q.id;
			var up = el('button', 'qa-upvote' + (store.getItem(key) ? ' voted' : ''), '▲ ' + q.votes);
			up.addEventListener('click', function () {
				if (store.getItem(key)) return;
				store.setItem(key, '1');
				up.classList.add('voted');
				socket.emit('qa-upvote', { qaId: qaId, questionId: q.id, sessionId: sessionId });
			});
			row.appendChild(up);
			row.appendChild(el('span', 'qa-question-text', q.text));
			list.appendChild(row);
		});
	}

	socket.on('qa-questions', function (data) {
		if (data && data.qaId) updateQA(data.qaId, data.questions || []);
	});

	// --- Workshop playground ---

	function renderPlayground(item) {
		var section = el('section', 'audience-item audience-playground');
		section.setAttribute('data-playground-id', item.id);
		section.appendChild(el('h2', null, 'Try it yourself'));

		var holder = el('div');
		section.appendChild(holder);
		mountPlayground(holder, item);

		var bar = el('div', 'workshop-bar');
		var done = el('button', 'workshop-btn workshop-done', '✓ Done');
		var stuck = el('button', 'workshop-btn workshop-stuck', "🙋 I'm stuck");
		var reset = el('button', 'workshop-btn workshop-reset', '↺ Reset code');
		reset.title = 'Go back to the code from the slide';

		function show(status) {
			done.setAttribute('aria-pressed', String(status === STATUS.DONE));
			stuck.setAttribute('aria-pressed', String(status === STATUS.STUCK));
		}
		function toggle(status) {
			var next = getStatus(item.id) === status ? STATUS.WORKING : status;
			store.setItem('anna-ws-' + item.id, next);
			show(next);
			sendStatus(item.id, next);
		}
		done.addEventListener('click', function () { toggle(STATUS.DONE); });
		stuck.addEventListener('click', function () { toggle(STATUS.STUCK); });
		reset.addEventListener('click', function () {
			if (!window.confirm('Replace your code with the code from the slide?')) return;
			store.removeItem('anna-pg-' + item.id);
			mountPlayground(holder, item);
		});
		show(getStatus(item.id));

		bar.appendChild(done);
		bar.appendChild(stuck);
		bar.appendChild(reset);
		section.appendChild(bar);
		section.appendChild(el('p', 'workshop-hint', 'Your progress is shared anonymously with the presenter.'));
		return section;
	}

	function mountPlayground(holder, item) {
		holder.textContent = '';
		var pg = el('div', 'playground');
		pg.setAttribute('data-lang', item.lang);
		var key = 'anna-pg-' + item.id;
		var saved = store.getItem(key);
		var parts = null;
		if (item.lang === 'multi') {
			parts = Object.assign({ js: '', html: '', css: '' }, item.parts);
			if (saved !== null) {
				try { parts = Object.assign(parts, JSON.parse(saved)); } catch (e) { /* keep the slide's code */ }
			}
			pg.setAttribute('data-js', parts.js);
			pg.setAttribute('data-html', parts.html);
			pg.setAttribute('data-css', parts.css);
		} else {
			pg.textContent = saved !== null ? saved : item.code;
		}
		holder.appendChild(pg);
		if (window.AnnaPlayground) {
			window.AnnaPlayground.mount(pg);
		}
		// Keep edits. A multi-file playground has one editor whose contents
		// change with the active tab, so save into the matching part.
		var textarea = pg.querySelector('textarea');
		if (!textarea) return;
		textarea.addEventListener('input', function () {
			if (!parts) {
				store.setItem(key, textarea.value);
				return;
			}
			var tab = pg.querySelector('.playground-tab.active');
			var part = MULTI_TABS[tab ? tab.textContent : ''];
			if (!part) return;
			parts[part] = textarea.value;
			store.setItem(key, JSON.stringify(parts));
		});
	}

	function getStatus(id) {
		return store.getItem('anna-ws-' + id) || STATUS.WORKING;
	}

	function sendStatus(id, status) {
		socket.emit('workshop-status', { playgroundId: id, status: status, sessionId: sessionId });
	}

	// --- Reactions ---

	document.querySelector('.reaction-bar').addEventListener('click', function (e) {
		var btn = e.target.closest('.reaction-btn');
		if (!btn) return;
		socket.emit('reaction', { type: btn.getAttribute('data-reaction') });
		floatReaction(btn.textContent);
	});

	socket.on('reaction-burst', function (data) {
		for (var emoji in data) {
			for (var i = 0; i < Math.min(data[emoji], 10); i++) {
				floatReaction(REACTIONS[emoji] || emoji);
			}
		}
	});

	function floatReaction(emoji) {
		var node = el('div', 'reaction-float', emoji);
		node.style.left = (20 + Math.random() * 60) + '%';
		document.body.appendChild(node);
		setTimeout(function () { node.remove(); }, 1500);
	}

	// --- Helpers ---

	function el(tag, className, text) {
		var node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	function emptyState(emoji, message) {
		var box = el('div', 'empty-state');
		box.appendChild(el('div', 'emoji', emoji));
		box.appendChild(el('p', null, message));
		return box;
	}

	function findItem(type, id) {
		var nodes = content.querySelectorAll('[data-' + (type === 'qa' ? 'qa' : 'poll') + '-id]');
		for (var i = 0; i < nodes.length; i++) {
			if (nodes[i].getAttribute('data-' + (type === 'qa' ? 'qa' : 'poll') + '-id') === id) return nodes[i];
		}
		return null;
	}
})();
