import {Actor} from './actor.mjs';
import {Signals} from './signals.mjs';
import St from './st.mjs';

export const Ornament = {NONE: 0, DOT: 1, CHECK: 2, HIDDEN: 3};

export class PopupMenu extends Signals {
    isOpen = false;
    items = [];
    built = 0;

    addMenuItem(item) {
        if (this.destroyed)
            throw new Error('The menu is destroyed');
        this.items.push(item);
        item.menuParent = this;
        this.built++;
    }

    removeAll() {
        for (const item of this.items)
            item.destroy();
        this.items = [];
    }

    open() {
        if (this.isOpen || this.items.length === 0)
            return;
        this.isOpen = true;
        this.emit('open-state-changed', true);
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this.emit('open-state-changed', false);
    }

    destroy() {
        this.close();
        this.removeAll();
        this.destroyed = true;
    }
}

export class PopupBaseMenuItem extends Actor {
    constructor(params = {}) {
        super();
        this.params = params;
        this.ornament = Ornament.HIDDEN;
    }

    setOrnament(ornament) {
        this.assertAlive();
        this.ornament = ornament;
    }

    // A click: the Shell runs the handlers and then closes the menu.
    activate() {
        this.assertAlive();
        this.emitting = true;
        try {
            this.emit('activate');
        } finally {
            this.emitting = false;
        }
        this.menuParent.top?.close();
        this.menuParent.close();
    }
}

export class PopupSeparatorMenuItem extends PopupBaseMenuItem {}

export class PopupMenuItem extends PopupBaseMenuItem {
    constructor(text, params) {
        super(params);
        this.label = new St.Label({text});
        this.add_child(this.label);
    }
}

export class PopupSubMenuMenuItem extends PopupMenuItem {
    constructor(text, wantIcon) {
        super(text);
        if (wantIcon)
            this.icon = new St.Icon({});
        this.menu = new PopupMenu();
    }

    destroy() {
        this.menu.destroy();
        super.destroy();
    }
}
