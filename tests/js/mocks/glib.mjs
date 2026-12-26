// GLib with a clock that moves only when a test calls clock.advance().
let monotonic = 5000000;
let sources = new Map();
let nextId = 0;

function add(delay, priority, callback) {
    if (!Number.isInteger(delay) || delay < 0 || delay > 0xffffffff)
        throw new Error(`Invalid delay ${delay}`);
    nextId++;
    sources.set(nextId, {delay, priority, callback, order: nextId, due: monotonic + delay});
    return nextId;
}

export const clock = {
    pending: () => sources.size,
    // Let time pass. Like in GJS, a source ends when its callback throws or
    // does not return true; what it throws is kept in `errors`.
    errors: [],
    advance(milliseconds) {
        const end = monotonic + milliseconds;
        for (;;) {
            const [next] = [...sources.entries()].filter(([, source]) => source.due <= end)
                .sort(([, a], [, b]) => a.due - b.due || a.priority - b.priority || a.order - b.order);
            if (!next)
                break;
            const [id, source] = next;
            monotonic = Math.max(monotonic, source.due);
            let again = false;
            try {
                again = source.callback() === true;
            } catch (e) {
                this.errors.push(e);
            }
            if (!again)
                sources.delete(id);
            else if (sources.has(id))
                source.due = monotonic + Math.max(1, source.delay);
        }
        monotonic = end;
    },
    reset() {
        sources = new Map();
        this.errors.length = 0;
    },
};

export default {
    PRIORITY_DEFAULT: 0,
    PRIORITY_DEFAULT_IDLE: 200,
    SOURCE_REMOVE: false,
    SOURCE_CONTINUE: true,
    USEC_PER_SEC: 1000000,
    Source: {
        remove(id) {
            if (!sources.delete(id))
                throw new Error(`Source ID ${id} was not found`);
        },
    },
    timeout_add: (priority, delay, callback) => add(delay, priority, callback),
    timeout_add_seconds: (priority, seconds, callback) => add(seconds * 1000, priority, callback),
    idle_add: (priority, callback) => add(0, priority, callback),
    get_monotonic_time: () => monotonic * 1000,
};
