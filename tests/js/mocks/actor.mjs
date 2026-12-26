import {Signals} from './signals.mjs';

// St/Clutter actor with ordered children (first child = leftmost). Calls that
// Clutter answers with a critical warning throw here.
export class Actor extends Signals {
    constructor(props = {}) {
        super();
        Signals.property(this, 'visible', true);
        this.children = [];
        this.parent = null;
        this.style = null;
        this.styleClasses = new Set(props.style_class?.split(' '));
        Object.assign(this, props);
    }

    assertAlive() {
        if (this.destroyed)
            throw new Error('Object has been already disposed');
    }

    insert_child_at_index(child, index) {
        this.assertAlive();
        child.assertAlive();
        if (child.parent)
            throw new Error('The child already has a parent');
        const last = this.children.length;
        this.children.splice(index < 0 || index > last ? last : index, 0, child);
        child.parent = this;
        this.moves = (this.moves ?? 0) + 1;
    }

    add_child(child) {
        this.insert_child_at_index(child, -1);
    }

    remove_child(child) {
        if (child.parent !== this)
            throw new Error('Not a child');
        this.children = this.children.filter(c => c !== child);
        child.parent = null;
        this.moves = (this.moves ?? 0) + 1;
    }

    set_child_at_index(child, index) {
        this.remove_child(child);
        this.insert_child_at_index(child, index);
    }

    get_children() {
        return [...this.children];
    }

    get_child_at_index(index) {
        return this.children[index] ?? null;
    }

    get_parent() {
        return this.parent;
    }

    add_style_class_name(name) {
        this.styleClasses.add(name);
    }

    set_style_class_name(name) {
        this.assertAlive();
        this.styleClasses = new Set(name.split(' '));
    }

    has_style_class_name(name) {
        return this.styleClasses.has(name);
    }

    get_style() {
        return this.style;
    }

    set_style(style) {
        this.assertAlive();
        this.style = style;
    }

    destroy() {
        this.assertAlive();
        if (this.emitting)
            throw new Error('Destroyed while its own signal is being emitted');
        this.parent?.remove_child(this);
        this.emit('destroy');
        for (const child of [...this.children])
            child.destroy();
        this.destroyed = true;
    }
}
