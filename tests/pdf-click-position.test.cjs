const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const handler = source.slice(source.indexOf('function kliklang$$module$synpdf'), source.indexOf('function startIntf$$module$synpdf'));

const menuHandler = source.slice(source.indexOf('function hideMenuHelp$$module$synpdf('), source.indexOf('// Re-render pages crisply'));
function clickScore(pageScroll, touch = false, popup = '') {
    const handlers = {}, clicks = [];
    const scroller = {
        0: { getBoundingClientRect: () => ({ left: 21, top: 115 - pageScroll }) },
        offset: () => ({ left: 21, top: 115 }),
        scrollLeft: () => 80,
        scrollTop: () => 450
    };
    const target = {
        on: (events, callback) => { handlers[events] = callback; },
        off() {}
    };
    let menuOpen = popup === 'menu', helpOpen = popup === 'help';
    const menu = { is: () => menuOpen, hide() { menuOpen = false; } };
    const help = { hasClass: () => helpOpen, removeClass() { helpOpen = false; } };
    const context = vm.createContext({
        $: selector => ({ '#notation-scroll': scroller, '#menu': menu, '#help': help })[selector] || target,
        window: {},
        touchDev$$module$synpdf: touch,
        opt$$module$synpdf: { annot: false },
        msc_wz$$module$synpdf: { x2time: (...args) => clicks.push(args) }
    });
    vm.runInContext(handler + menuHandler, context);
    const point = { clientX: 321, clientY: 318 - pageScroll };
    const event = type => ({
        ...point, type, stopPropagation() {}, preventDefault() {},
        originalEvent: { touches: [point], changedTouches: [point] }
    });
    context.kliklang$$module$synpdf(event(touch ? 'touchstart' : 'mousedown'));
    if (popup) {
        assert.equal(menuOpen || helpOpen, false);
        assert.equal(handlers[touch ? 'touchend' : 'mouseup'], undefined);
        context.kliklang$$module$synpdf(event(touch ? 'touchstart' : 'mousedown'));
    }
    handlers[touch ? 'touchend' : 'mouseup'](event(touch ? 'touchend' : 'mouseup'));
    return clicks[0].slice(0, 2);
}

for (const touch of [false, true]) {
    test(`${touch ? 'touch' : 'mouse'} selects the same score position after the page scrolls`, () => {
        assert.deepEqual(clickScore(0, touch), [380, 653]);
        assert.deepEqual(clickScore(110, touch), [380, 653]);
    });
}

for (const popup of ['menu','help']) {
    test('a score click closes ' + popup + ' and the next click selects the measure', () => {
        assert.deepEqual(clickScore(0,false,popup),[380,653]);
        assert.deepEqual(clickScore(0,true,popup),[380,653]);
    });
}
