import {Actor} from './actor.mjs';
import {Signals} from './signals.mjs';

class ExtensionManager extends Signals {
    lookup() {
        return undefined;
    }
}
export const extensionManager = new ExtensionManager();

export const panel = {
    reset() {
        this.statusArea = {};
        for (const name of ['_leftBox', '_centerBox', '_rightBox'])
            this[name] = new Actor();
    },

    addToStatusArea(role, indicator, position = 0, box = 'right') {
        if (this.statusArea[role])
            throw new Error(`Extension point conflict: there is already a status indicator for role ${role}`);
        this.statusArea[role] = indicator;
        this[`_${box}Box`].insert_child_at_index(indicator.container, position);
        indicator.connect('destroy', () => {
            this.statusArea[role] = null;
        });
    },
};
panel.reset();
