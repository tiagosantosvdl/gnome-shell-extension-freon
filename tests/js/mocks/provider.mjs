// Stand-in for a sensor provider; the test gives its answers. The query of the
// module's URL is the name of the provider it replaces.
import {providers} from './system.mjs';

const name = new URL(import.meta.url).search.slice(1);

export default class {
    name = name;
    data = null;
    answered = false;
    missing = false;
    refreshed = 0;
    destroyed = false;

    constructor(onUpdate) {
        this._onUpdate = onUpdate;
        if (providers.get(name) && !providers.get(name).destroyed)
            throw new Error(`Two ${name} providers at the same time`);
        providers.set(name, this);
    }

    refresh() {
        if (this.destroyed)
            throw new Error(`${name} is destroyed`);
        this.refreshed++;
        if (this.throws)
            throw new Error('broken provider');
    }

    destroy() {
        if (this.destroyed)
            throw new Error(`${name} is destroyed already`);
        this.destroyed = true;
    }

    // Ends a reading; null for one that failed.
    answer(data, {missing = false} = {}) {
        this.data = data && {temp: [], gpu: [], disks: [], rpm: [], volt: [], power: [], battery: [], ...data};
        this.answered = true;
        this.missing = missing;
        this._onUpdate();
    }
}
