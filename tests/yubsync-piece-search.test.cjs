const { test } = require('node:test');
const assert = require('node:assert/strict');
const { indexPieces, searchPieces } = require('../js/yubsync-piece-search.js');

const pieces = indexPieces([
    ['', 'Select piece...'],
    ['8', 'Bach, Johann Sebastian - The Well-Tempered Clavier, Book 1 (1-12) - (id# 8)'],
    ['10', 'Bach, Johann Sebastian - The Well-Tempered Clavier, Book 1 (13-24) - (id# 10)'],
    ['42', 'Dvořák, Antonín - Symphony No. 8 - (id# 42)'],
    ['12', 'Beethoven, Ludwig van - Symphony No. 5 - (id# 12)']
].map(([value, textContent]) => ({ value, textContent })));
const ids = query => searchPieces(pieces, query).map(piece => piece.id);

test('piece search supports accents, initials, partial titles and reordered words', () => {
    assert.deepEqual(ids(''), ['8', '10', '42', '12']);
    assert.deepEqual(ids('BACH wtc'), ['8', '10']);
    assert.deepEqual(ids('13-24 well temp Bach'), ['10']);
    assert.deepEqual(ids('sym dvorak'), ['42']);
    assert.deepEqual(ids('dvoř'), ['42']);
    assert.deepEqual(ids('8')[0], '8');
});

test('piece search tolerates small spelling errors while keeping numbers exact', () => {
    for (const query of ['beethovn', 'beethovenn', 'beethovan', 'beethvoen']) {
        assert.deepEqual(ids(query), ['12']);
    }
    assert.deepEqual(ids('bach 1424'), []);
    assert.deepEqual(ids('zzzzzz'), []);
});
