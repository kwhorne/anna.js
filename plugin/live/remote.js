/**
 * Anna.js Live — phone remote
 *
 * Next / previous slide and black screen, the speaker notes for the
 * current slide, a timer, and what the speaker view shows live: attendees
 * connected, workshop progress and questions.
 *
 * The secret comes in the URL fragment (from the QR code in the speaker
 * view). It is moved to sessionStorage and taken out of the address bar,
 * so a reload still works but the link is not left in the history.
 */
(function () {
	'use strict';

	var LANGUAGE_NAMES = { javascript: 'JavaScript', html: 'HTML', css: 'CSS', multi: 'HTML/CSS/JS' };
	var NEW_FOR = 8000;

	var token = window.location.hash.slice(1);
	try {
		if (token) {
			sessionStorage.setItem('anna-remote-token', token);
			history.replaceState(null, '', window.location.pathname);
		} else {
			token = sessionStorage.getItem('anna-remote-token') || '';
		}
	} catch (e) { /* private mode: keep the token in memory */ }

	var $ = function (id) { return document.getElementById(id); };
	var connDot = $('conn-dot');
	var connText = $('conn-text');
	var banner = $('banner');
	var buttons = [$('prev'), $('pause'), $('laser'), $('next-btn')];

	var slide = null;
	var participants = 0;
	var progress = {};
	var questions = {};
	var answered = {};
	var seen = null;
	var denied = false;
	var presenterOpen = true;

	try {
		(JSON.parse(localStorage.getItem('anna-remote-answered')) || []).forEach(function (id) { answered[id] = true; });
	} catch (e) { /* ignore */ }

	function el(tag, className, text) {
		var node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	// --- Connection ---

	if (!token) {
		showBanner('This page needs the code from the speaker view. Press S on the presentation, then 📱 Phone remote, and scan it.', true);
		setControls(false);
		return;
	}

	var socket = io();

	socket.on('connect', function () {
		connDot.className = 'remote-dot connected';
		connText.textContent = 'Connected';
		socket.emit('remote-hello', { token: token });
	});

	socket.on('disconnect', function () {
		connDot.className = 'remote-dot error';
		connText.textContent = 'Reconnecting…';
		setControls(false);
	});

	socket.on('remote-denied', function () {
		denied = true;
		showBanner('This link is no longer valid (anna live was restarted). Scan the code in the speaker view again.', true);
		setControls(false);
	});

	socket.on('remote-status', function (data) {
		presenterOpen = !!(data && data.presenter);
		updateBanner();
		setControls(presenterOpen);
	});

	function updateBanner() {
		if (denied) return;
		if (presenterOpen) hideBanner();
		else showBanner('The presentation is not open. Open it on the presenter\'s machine to change slides.', false);
	}

	function showBanner(text, isError) {
		banner.textContent = text;
		banner.className = 'remote-banner' + (isError ? ' error' : '');
		banner.hidden = false;
	}

	function hideBanner() {
		banner.hidden = true;
	}

	function setControls(enabled) {
		buttons.forEach(function (b) { b.disabled = !enabled; });
		if (!enabled) setLaser(false);
	}

	// --- Controls ---

	function send(action) {
		if (!socket.connected || denied) return;
		socket.emit('remote-command', { action: action });
		if (navigator.vibrate) navigator.vibrate(10);
	}

	$('prev').addEventListener('click', function () { send('prev'); });
	$('next-btn').addEventListener('click', function () { send('next'); });
	$('pause').addEventListener('click', function () { send('pause'); });

	// Swipe left for next, right for previous
	var touchX = null;
	var touchY = null;
	document.addEventListener('touchstart', function (e) {
		if (e.touches.length !== 1) return;
		touchX = e.touches[0].clientX;
		touchY = e.touches[0].clientY;
	}, { passive: true });
	document.addEventListener('touchend', function (e) {
		if (touchX === null || laserOn || $('next-btn').disabled) return;
		var dx = e.changedTouches[0].clientX - touchX;
		var dy = e.changedTouches[0].clientY - touchY;
		touchX = null;
		if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) send(dx < 0 ? 'next' : 'prev');
	}, { passive: true });

	// --- Laser pointer ---
	// The pad has the slide's shape: where the finger is on the pad, the
	// dot is on the slide. Positions go out at most every 30 ms, and again
	// while the finger rests, so the dot doesn't time out on the screen.

	var laserOn = false;
	var padEl = $('pad');
	var padSlide = $('pad-slide');
	var padDot = $('pad-dot');
	var laserBtn = $('laser');
	var pointerId = null;
	var lastPos = null;
	var lastSent = 0;
	var pending = null;
	var keepAlive = null;

	function setLaser(on) {
		// Also called before this part has run (no token): nothing to do then
		if (!!laserOn === on || !laserBtn) return;
		laserOn = on;
		laserBtn.setAttribute('aria-pressed', String(on));
		padEl.hidden = !on;
		if (!on) endPointer();
	}

	laserBtn.addEventListener('click', function () {
		setLaser(!laserOn);
		if (navigator.vibrate) navigator.vibrate(10);
	});

	function sendPosition() {
		pending = null;
		if (!lastPos || !socket.connected) return;
		lastSent = Date.now();
		socket.emit('remote-pointer', { x: lastPos.x, y: lastPos.y });
	}

	function track(e) {
		var r = padSlide.getBoundingClientRect();
		var x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
		var y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
		lastPos = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
		padDot.style.left = (x * 100) + '%';
		padDot.style.top = (y * 100) + '%';
		var wait = 30 - (Date.now() - lastSent);
		if (wait <= 0) sendPosition();
		else if (!pending) pending = setTimeout(sendPosition, wait);
	}

	function endPointer() {
		if (pointerId === null) return;
		pointerId = null;
		lastPos = null;
		clearTimeout(pending);
		pending = null;
		clearInterval(keepAlive);
		padSlide.classList.remove('active');
		if (socket.connected) socket.emit('remote-pointer', { hide: true });
	}

	padSlide.addEventListener('pointerdown', function (e) {
		if (pointerId !== null) return;
		pointerId = e.pointerId;
		try { padSlide.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
		padSlide.classList.add('active');
		track(e);
		keepAlive = setInterval(function () { if (lastPos) sendPosition(); }, 700);
		e.preventDefault();
	});

	padSlide.addEventListener('pointermove', function (e) {
		if (e.pointerId === pointerId) track(e);
	});

	['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) {
		padSlide.addEventListener(type, function (e) {
			if (e.pointerId === pointerId) endPointer();
		});
	});

	// --- Slide ---

	socket.on('remote-slide', function (data) {
		if (!data) return;
		slide = data;
		$('counter').textContent = data.index > 0 ? data.index + ' / ' + data.total : '';
		$('title').textContent = data.title || '';
		$('next').textContent = data.next
			? 'Next: ' + (data.next.title || 'untitled slide')
			: (data.index > 0 ? 'Last slide' : '');
		// Notes come from the presenter's own Markdown, rendered by anna
		$('notes').innerHTML = data.notes || '';
		renderExercises();
	});

	// --- Timer ---

	var startKey = 'anna-remote-start';
	var start = Number(sessionStorage.getItem(startKey)) || Date.now();
	sessionStorage.setItem(startKey, String(start));

	$('elapsed').addEventListener('click', function () {
		start = Date.now();
		sessionStorage.setItem(startKey, String(start));
		tick();
	});

	function pad(n) { return n < 10 ? '0' + n : String(n); }

	function tick() {
		var sec = Math.floor((Date.now() - start) / 1000);
		var h = Math.floor(sec / 3600);
		var m = Math.floor(sec / 60) % 60;
		$('elapsed-time').textContent = (h ? h + ':' + pad(m) : m) + ':' + pad(sec % 60);
		var now = new Date();
		$('clock').textContent = pad(now.getHours()) + ':' + pad(now.getMinutes());
	}
	tick();
	setInterval(tick, 1000);

	// --- Live: attendees and workshop progress ---

	socket.on('audience-count', function (data) {
		if (!data || typeof data.participants !== 'number') return;
		participants = data.participants;
		$('count').textContent = participants + ' connected';
		renderExercises();
	});

	socket.on('workshop-progress', function (data) {
		if (!data || !data.playgroundId) return;
		progress[data.playgroundId] = data;
		renderExercises();
	});

	function renderExercises() {
		var box = $('exercises');
		box.innerHTML = '';
		var list = slide ? slide.playgrounds : [];
		list.forEach(function (pg, i) {
			var p = progress[pg.id] || { done: 0, stuck: 0 };
			var total = Math.max(participants, p.done + p.stuck);
			var item = el('div', 'remote-exercise');
			var label = (LANGUAGE_NAMES[pg.lang] || pg.lang || 'Playground') + (pg.step ? ' · step ' + pg.step : '');
			item.appendChild(el('div', 'remote-exercise-name', (list.length > 1 ? (i + 1) + '. ' : '') + label));

			var bar = el('div', 'remote-bar');
			var done = el('div', 'remote-bar-done');
			done.style.width = (total ? p.done / total * 100 : 0) + '%';
			var stuck = el('div', 'remote-bar-stuck');
			stuck.style.width = (total ? p.stuck / total * 100 : 0) + '%';
			bar.appendChild(done);
			bar.appendChild(stuck);
			item.appendChild(bar);

			var text = el('div', 'remote-exercise-text', '✓ ' + p.done + ' of ' + total + ' done');
			if (p.stuck > 0) text.appendChild(el('span', 'stuck', '  ·  🙋 ' + p.stuck + ' stuck'));
			item.appendChild(text);
			box.appendChild(item);
		});
	}

	// --- Questions ---

	socket.on('qa-questions', function (data) {
		if (!data || !data.qaId || !Array.isArray(data.questions)) return;
		questions[data.qaId] = data.questions;
		renderQuestions();
	});

	function renderQuestions() {
		var all = [];
		Object.keys(questions).forEach(function (qaId) {
			questions[qaId].forEach(function (q) { all.push(q); });
		});

		var firstRender = seen === null;
		if (firstRender) seen = {};
		var now = Date.now();

		all.sort(function (a, b) {
			return (answered[a.id] ? 1 : 0) - (answered[b.id] ? 1 : 0) ||
				(b.votes || 0) - (a.votes || 0) || a.timestamp - b.timestamp;
		});

		var list = $('questions');
		list.innerHTML = '';
		all.forEach(function (q) {
			if (!seen[q.id]) {
				seen[q.id] = firstRender ? 1 : now;
				if (!firstRender) setTimeout(renderQuestions, NEW_FOR + 50);
			}
			var li = el('li', 'remote-question' + (answered[q.id] ? ' answered' : ''));
			if (now - seen[q.id] < NEW_FOR && !answered[q.id]) li.classList.add('is-new');
			li.appendChild(el('span', 'remote-question-votes', '▲' + (q.votes || 0)));
			li.appendChild(el('span', 'remote-question-text', q.text));
			var btn = el('button', 'remote-question-done', '✓');
			btn.type = 'button';
			btn.setAttribute('aria-label', answered[q.id] ? 'Mark as not answered' : 'Mark as answered');
			btn.addEventListener('click', function () {
				if (answered[q.id]) delete answered[q.id];
				else answered[q.id] = true;
				try { localStorage.setItem('anna-remote-answered', JSON.stringify(Object.keys(answered).slice(-500))); } catch (e) { /* ignore */ }
				renderQuestions();
			});
			li.appendChild(btn);
			list.appendChild(li);
		});
	}
})();
