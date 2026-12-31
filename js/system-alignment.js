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

    // Return a scroll position in score units, or null to use the normal top guide.
    function target(mode, measure, viewportHeight, scale = 1) {
        const overflow = measure.h * scale - viewportHeight;
        if (viewportHeight <= 0 || overflow <= 0) return null;
        if (mode === 'middle') return measure.y + overflow / (2 * scale);
        if (mode === 'bottom') return measure.y + (overflow + 100) / scale;
        return null;
    }

    return { get, set, cycle, target, key };
})();
