/**
 * Anna.js article — page script for `anna export --article`.
 * Colors code blocks; the playground, terminal and Mermaid scripts start
 * themselves when there is no presentation.
 */
(function () {
	'use strict';

	function highlight() {
		var blocks = document.querySelectorAll('pre code');
		for (var i = 0; i < blocks.length; i++) {
			if (window.AnnaHighlight) window.AnnaHighlight.highlightBlock(blocks[i]);
			else if (window.hljs) window.hljs.highlightBlock(blocks[i]);
		}
	}

	// In a presentation the editor has a fixed height and scrolls; in an
	// article show the whole program (up to a limit) and grow while typing
	var MAX_EDITOR_HEIGHT = 640;

	function fitEditors() {
		var editors = document.querySelectorAll('.playground-editor');
		for (var i = 0; i < editors.length; i++) {
			(function (editor) {
				var textarea = editor.querySelector('textarea');
				if (!textarea) return;
				var fit = function () {
					editor.style.minHeight = '0';
					var height = Math.min(textarea.scrollHeight, MAX_EDITOR_HEIGHT);
					editor.style.minHeight = Math.max(height, 150) + 'px';
				};
				textarea.addEventListener('input', fit);
				fit();
			})(editors[i]);
		}
	}

	function start() {
		highlight();
		fitEditors();
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start);
	} else {
		start();
	}
})();
