// What the stand-ins record, for the tests to look at.
export const providers = new Map();
export const spawned = [];

export function reset() {
    providers.clear();
    spawned.length = 0;
}
