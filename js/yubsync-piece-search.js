// Keep the original select as the source of piece IDs and part-loading events.
(() => {
    'use strict';
    const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

    function indexPieces(options) {
        return Array.from(options).filter(option => option.value).map(option => {
            const label = option.textContent.trim();
            const text = normalize(label);
            const words = text.split(' ');
            return { id: option.value, label, text, words, initials: words.map(word => word[0]).join('') };
        });
    }

    // Allow one omitted, added, replaced or transposed letter in a word.
    function nearWord(term, word) {
        if (Math.abs(term.length - word.length) > 1) return false;
        let i = 0;
        while (i < term.length && term[i] === word[i]) i++;
        if (term.length < word.length) return term.slice(i) === word.slice(i + 1);
        if (term.length > word.length) return term.slice(i + 1) === word.slice(i);
        return term.slice(i + 1) === word.slice(i + 1) ||
            (term[i] === word[i + 1] && term[i + 1] === word[i] && term.slice(i + 2) === word.slice(i + 2));
    }

    function searchPieces(pieces, query) {
        const text = normalize(query);
        if (!text) return pieces;
        const terms = text.split(' ');
        const matches = [];
        for (const piece of pieces) {
            let rank = piece.id === text ? -1 : piece.text.includes(text) ? 0 : 1;
            for (const term of terms) {
                if (piece.text.includes(term)) continue;
                if (term.length >= 3 && piece.initials.includes(term)) rank += 1;
                else if (term.length >= 4 && !/\d/.test(term) && piece.words.some(word => nearWord(term, word))) rank += 2;
                else { rank = Infinity; break; }
            }
            if (Number.isFinite(rank)) matches.push({ piece, rank });
        }
        return matches.sort((a, b) => a.rank - b.rank).map(match => match.piece);
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { indexPieces, searchPieces };
    if (typeof document === 'undefined') return;
    const select = document.getElementById('piece_id1');
    const input = document.getElementById('sync-piece-search');
    const list = document.getElementById('sync-piece-results');
    if (!select || !input || !list) return;
    const pieces = indexPieces(select.options);
    let results = [], active = -1;

    function close() {
        list.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
        input.value = select.value ? select.selectedOptions[0].textContent.trim() : '';
        input.title = input.value;
        input.scrollLeft = 0;
    }
    function choose(index) {
        const piece = results[index];
        if (!piece) return;
        select.value = piece.id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
    }
    function highlight(index) {
        list.children[active]?.setAttribute('aria-selected', 'false');
        active = index;
        const option = list.children[active];
        if (!option) return;
        option.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
    }
    function show(query) {
        results = searchPieces(pieces, query);
        active = -1;
        input.removeAttribute('aria-activedescendant');
        list.replaceChildren();
        for (const [index, piece] of results.entries()) {
            const row = document.createElement('div');
            row.id = 'sync-piece-' + piece.id;
            row.setAttribute('role', 'option');
            row.textContent = piece.label;
            row.addEventListener('click', () => choose(index));
            list.append(row);
        }
        if (!results.length) list.textContent = 'No matching pieces';
        list.hidden = false;
        list.scrollTop = 0;
        input.setAttribute('aria-expanded', 'true');
        if (results.length && query.trim()) highlight(0);
    }

    // Search from a blank field. Leaving without a choice restores the current piece.
    input.addEventListener('focus', () => { input.value = ''; show(''); });
    input.addEventListener('input', () => show(input.value));
    input.addEventListener('blur', close);
    list.addEventListener('mousedown', event => event.preventDefault());
    input.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.isComposing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            input.blur();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(active);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = active + (event.key === 'ArrowDown' ? 1 : -1);
            if (results.length) highlight(Math.max(0, Math.min(results.length - 1, next)));
        }
    });
    select.hidden = true;
    select.labels[0].htmlFor = input.id;
    input.hidden = false;
    close();
})();
