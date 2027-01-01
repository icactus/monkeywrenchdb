// Shared by the score viewer and YubSync, whose measure coordinates are unzoomed.
const SystemAlignment = (() => {
    const modes = ['top', 'middle', 'bottom'];
    const key = 'systemAlignment';
    let sessionMode = null;

    function get() {
        if (sessionMode) return sessionMode;
        try {
            const mode = localStorage.getItem(key);
            if (modes.includes(mode)) return mode;
            return localStorage.getItem('alignTallSystemsBottom') === '1' ? 'bottom' : 'top';
        } catch (error) { return 'top'; }
    }

    function set(mode) {
        if (!modes.includes(mode)) return;
        try {
            localStorage.setItem(key, mode);
            sessionMode = null;
        } catch (error) { sessionMode = mode; }
    }

    function cycle() {
        set(modes[(modes.indexOf(get()) + 1) % modes.length]);
    }

    // Measure only the part of the score on screen. The outer page and the
    // score scroll independently, while the guide is fixed to the window.
    function viewport(scroller) {
        const top = scroller.getBoundingClientRect().top + scroller.clientTop;
        const start = Math.max(0, top);
        const end = Math.min(window.innerHeight, top + scroller.clientHeight);
        return { top: start, offset: start - top, height: Math.max(0, end - start) };
    }

    const guideHeight = 30;
    function margin(scroller, measure, previous, scale, pointerY) {
        const preferred = pointerY == null ? (previous * scale || guideHeight + 15)
            : pointerY - viewport(scroller).top + guideHeight / 2;
        return Math.max(guideHeight, Math.min(preferred, (measure.scrollY ?? measure.y) * scale)) / scale;
    }

    // Keep the preferred guide margin for later systems. Only the space left
    // after fitting this system is available for its actual margin.
    let lastLayout;
    function position(scroller, measure, preferred, scale = 1, mode = get()) {
        const view = viewport(scroller);
        // On sloped scans one measure can fit while the far end is clipped.
        const y = measure.scrollY ?? measure.y;
        const spare = view.height - (measure.scrollH ?? measure.h) * scale;
        const tall = view.height > 0 && spare < 0;
        let inset = Math.max(0, Math.min(preferred * scale, y * scale, spare));
        if (tall && mode === 'middle') inset = spare / 2;
        if (tall && mode === 'bottom') inset = spare - 100;

        const guide = document.getElementById('rollijn');
        if (guide) {
            const height = Math.max(0, Math.min(guideHeight, inset));
            guide.style.height = height + 'px';
            guide.style.top = (view.top + Math.max(0, inset - height)) + 'px';
        }
        const target = Math.max(0, y - (view.offset + inset) / scale);
        lastLayout = { ...view, scrollTop: Math.round(target * scale) };
        return { target, tall, showGuide: !tall || mode === 'top' };
    }

    // A sticky header can change the score area without a window resize.
    // Keep a manual scroll (including wheel movement past the header) intact.
    function watch(scroller, realign) {
        function update() {
            if (!lastLayout || scroller.__pinchCenter) return;
            const view = viewport(scroller);
            if (!view.height || (view.top === lastLayout.top && view.height === lastLayout.height &&
                view.offset === lastLayout.offset)) return;
            realign(Math.abs(scroller.scrollTop - lastLayout.scrollTop) > 1);
        }
        new ResizeObserver(update).observe(scroller);
        window.addEventListener('scroll', update, { passive: true });
    }

    return { get, set, cycle, viewport, margin, position, watch, key };
})();
