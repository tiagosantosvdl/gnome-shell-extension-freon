// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

// Setting a label's text lays it out again, even when the text is the same.
export function setText(label, text) {
    if (label.text !== text)
        label.text = text;
}

// Menu row of one reading; `row` is described in menuRows.js.
export default class FreonItem extends PopupMenu.PopupBaseMenuItem {
    static {
        GObject.registerClass(this);
    }

    constructor(row, gicon) {
        super();
        this._name = new St.Label({x_align: Clutter.ActorAlign.START, x_expand: true});
        // A reading under a device heading is indented.
        if (row.grouped)
            this._name.add_style_class_name('freon-item-grouped');
        this._value = new St.Label();
        this.add_child(new St.Icon({style_class: 'popup-menu-icon', gicon}));
        this.add_child(this._name);
        this.add_child(this._value);
    }

    update(row, selected) {
        setText(this._name, row.displayName || row.label);
        setText(this._value, row.value);
        this.setOrnament(selected ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.HIDDEN);
    }
}
