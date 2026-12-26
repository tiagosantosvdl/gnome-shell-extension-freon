// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import SensorsUtil from './sensorsUtil.js';
import FreeipmiUtil from './freeipmiUtil.js';
import LiquidctlUtil from './liquidctlUtil.js';
import BatteryUtil from './batteryUtil.js';
import NvidiaUtil from './nvidiaUtil.js';
import Udisks2Util from './udisks2.js';
import SmartctlUtil from './smartctlUtil.js';
import NvmecliUtil from './nvmecliUtil.js';

import FreonItem, {setText} from './freonItem.js';
import {AVERAGE_KEY, MAXIMUM_KEY, WARNING, collectReadings, fullNames, groupRows, isReading, readingRows,
    rowsSignature, unavailableRows, valueFormatter} from './menuRows.js';
import {MANAGED_CLASS, PanelSpacing, applySpacing, isInVerticalPanel} from './panelSpacing.js';
import {KINDS_WITH_ICON, migrateHotSensors, onValueChange} from './sensorLogic.js';

const WIKI = 'https://github.com/UshakovVasilii/gnome-shell-extension-freon/wiki';

// Providers by the setting that turns them on, in the order of their readings.
const PROVIDERS = {
    'use-generic-lmsensors': SensorsUtil,
    'freeimpi-selected': FreeipmiUtil,
    'use-generic-liquidctl': LiquidctlUtil,
    'show-battery-stats': BatteryUtil,
    'use-gpu-nvidia': NvidiaUtil,
    'use-drive-udisks2': Udisks2Util,
    'use-drive-smartctl': SmartctlUtil,
    'use-drive-nvmecli': NvmecliUtil,
};
const LM_SENSORS = 'use-generic-lmsensors';

// Settings that change what is shown of the readings already there.
const DISPLAY_SETTINGS = [
    'show-icon-on-panel', 'unit', 'show-decimal-value',
    'show-temperature-unit', 'show-rotationrate-unit', 'show-voltage-unit', 'show-power-unit',
    'show-temperature', 'show-rotationrate', 'show-voltage', 'show-power',
    'group-temperature', 'group-rotationrate', 'group-voltage',
];

const MIN_INTERVAL_SECONDS = 1;
const MAX_INTERVAL_SECONDS = 60;
// Extensions that start later can take the place in the panel.
const CHECK_POSITION_MS = 500;

class FreonMenuButton extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    // Starts nothing: start() does, once the button is in the panel.
    constructor(extension, settings) {
        super(0, 'Freon');

        this._extension = extension;
        this._settings = settings;
        this._settingsIds = [];
        this._spacing = null;

        this._providers = new Map();
        this._intervalId = 0;
        this._positionId = 0;
        this._updateId = 0;

        // Panel readings by key: {icon, label}; `icon` is null when icons are off.
        this._panelItems = new Map();
        this._initialIcon = null;
        // All icons and labels on the panel, in their order.
        this._panelActors = [];
        // Name and icon of the selected readings when they were last seen.
        this._known = new Map([
            [AVERAGE_KEY, {name: _('Average'), icon: 'temperature'}],
            [MAXIMUM_KEY, {name: _('Maximum'), icon: 'temperature'}],
        ]);
        // Menu item of each row; null for a separator.
        this._menuItems = [];
        this._menuSignature = null;

        this._gicons = this._createGicons(extension.path);
        // Dash to Panel styles what enters the panel, except a layout with this class.
        this._menuLayout = new St.BoxLayout({style_class: MANAGED_CLASS});
        this.add_child(this._menuLayout);

        this.connect('destroy', () => this._stop());
    }

    start() {
        // Space the readings from Dash to Panel's status item spacing while it is active.
        this._spacing = new PanelSpacing(Main.extensionManager, () => this._applySpacing());
        this._menuLayout.connectObject('notify::mapped', () => this._applySpacing(), this);

        this._onSetting('hot-sensors', () => {
            this._queueUpdate();
            this._syncInterval();
        });
        this._onSetting('update-time', () => {
            this._stopInterval();
            this._syncInterval();
        });
        this._onSetting('position-in-panel', () => this._place());
        this._onSetting('panel-box-index', () => this._place());
        for (const key of DISPLAY_SETTINGS)
            this._onSetting(key, () => this._queueUpdate());
        for (const key of Object.keys(PROVIDERS)) {
            this._onSetting(key, () => {
                this._syncProviders();
                this._queueUpdate();
            });
        }

        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._refresh();
            this._syncInterval();
        });

        // The first readings do not wait for the interval.
        this._syncProviders();
        this._syncInterval();
        this._update();

        this._positionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CHECK_POSITION_MS, () => {
            this._positionId = 0;
            this._place();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop() {
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        this._stopInterval();
        if (this._positionId)
            GLib.Source.remove(this._positionId);
        this._positionId = 0;
        if (this._updateId)
            GLib.Source.remove(this._updateId);
        this._updateId = 0;

        for (const provider of this._providers.values())
            provider.destroy();
        this._providers.clear();

        this._spacing?.destroy();
        this._spacing = null;
    }

    _onSetting(key, callback) {
        this._settingsIds.push(
            this._settings.connect(`changed::${key}`, onValueChange(this._settings, key, callback)));
    }

    _debug(message) {
        if (this._settings.get_boolean('debug'))
            console.log(`Freon: ${message}`);
    }

    _createGicons(path) {
        const file = name => Gio.icon_new_for_string(`${path}/icons/${name}-symbolic.svg`);
        const icons = {
            'temperature': file('freon-temperature-plain'),
            'initial': file('material-icons/material-gpu-temperature'),
            'voltage': file('freon-voltage'),
            'fan': file('freon-fan'),
            'power': file('freon-voltage'),
            'battery': file('freon-battery'),
        };
        // Thermometer combined with a device glyph, per device kind.
        for (const kind of KINDS_WITH_ICON)
            icons[`temperature-${kind}`] = file(`freon-temperature-${kind}`);
        return icons;
    }

    // Position in the panel

    // Box ('left', 'center' or 'right') and index in it from the settings.
    get wantedPlace() {
        const box = ['left', 'center', 'right'][this._settings.get_int('position-in-panel')] ?? 'right';
        return {box, index: this._settings.get_int('panel-box-index')};
    }

    // Leaves the button alone when it is in its place already: taking it out
    // and putting it back lays out the whole panel again.
    _place() {
        const {box, index} = this.wantedPlace;
        const parent = {left: Main.panel._leftBox, center: Main.panel._centerBox, right: Main.panel._rightBox}[box];
        const current = this.container.get_parent();
        if (!parent || !current)
            return;

        if (current === parent) {
            const children = parent.get_children();
            const last = children.length - 1;
            if (children.indexOf(this.container) === (index < 0 ? last : Math.min(index, last)))
                return;
        }
        current.remove_child(this.container);
        parent.insert_child_at_index(this.container, index);
    }

    // Readings

    _syncProviders() {
        for (const [key, ProviderClass] of Object.entries(PROVIDERS)) {
            const wanted = !!this._settings.get_value(key).unpack();
            const provider = this._providers.get(key);
            if (wanted && !provider) {
                const added = new ProviderClass(() => {
                    this._debug(`${added.name} updated`);
                    this._queueUpdate();
                });
                this._providers.set(key, added);
                added.refresh();
            } else if (!wanted && provider) {
                provider.destroy();
                this._providers.delete(key);
            }
        }
    }

    _refresh() {
        for (const provider of this._providers.values())
            provider.refresh();
    }

    // Reads the sensors only while someone can see the result.
    _syncInterval() {
        const wanted = this._selected().length > 0 || this.menu.isOpen;
        if (!wanted) {
            this._stopInterval();
        } else if (!this._intervalId) {
            const seconds = Math.min(Math.max(this._settings.get_int('update-time'), MIN_INTERVAL_SECONDS),
                MAX_INTERVAL_SECONDS);
            this._intervalId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                // GJS ends a timer whose callback throws.
                try {
                    this._refresh();
                } catch (e) {
                    console.error(e, 'Freon: reading the sensors');
                }
                return GLib.SOURCE_CONTINUE;
            });
            this._refresh();
        }
    }

    _stopInterval() {
        if (this._intervalId)
            GLib.Source.remove(this._intervalId);
        this._intervalId = 0;
    }

    // Display

    _selected() {
        return [...new Set(this._settings.get_strv('hot-sensors'))];
    }

    // One update for everything that happens at the same time, and outside of
    // the signal handler of a menu item that the update can remove.
    _queueUpdate() {
        if (this._updateId)
            return;
        this._updateId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._updateId = 0;
            try {
                this._update();
            } catch (e) {
                console.error(e, 'Freon: showing the readings');
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _update() {
        // Always in the same order: it decides which of two readings with the
        // same label gets a number.
        const providers = Object.keys(PROVIDERS).map(key => this._providers.get(key)).filter(Boolean);
        const rows = this._readingRows(providers.map(provider => provider.data));

        let selected = this._selected();
        // With a provider missing from the rows, a name can seem to belong to
        // one sensor while there are more.
        if (providers.every(provider => provider.data || provider.missing))
            selected = this._migrate(selected, rows);

        this._remember(selected, rows);
        this._syncPanel(selected, rows);

        // Until every provider has answered, a reading that is not there yet
        // cannot be called unavailable.
        const complete = providers.every(provider => provider.answered);
        const unavailable = complete ? unavailableRows(selected, rows, this._known) : [];
        this._syncMenu([...this._group(rows), ...unavailable], selected, this._hint(rows));
    }

    _readingRows(data) {
        const enabled = key => this._settings.get_boolean(key);
        const readings = collectReadings(data, {
            temperature: enabled('show-temperature'),
            rotationRate: enabled('show-rotationrate'),
            voltage: enabled('show-voltage'),
            power: enabled('show-power'),
        });
        const format = valueFormatter({
            fahrenheit: this._settings.get_int('unit') === 1,
            decimals: enabled('show-decimal-value'),
            temperatureUnit: enabled('show-temperature-unit'),
            fanUnit: enabled('show-rotationrate-unit') ? _(' rpm') : '',
            voltageUnit: enabled('show-voltage-unit') ? _('V') : '',
            powerUnit: enabled('show-power-unit') ? _('W') : '',
        });
        return readingRows(readings, format, {average: _('Average'), maximum: _('Maximum')});
    }

    _group(rows) {
        return groupRows(rows, {
            temperature: this._settings.get_boolean('group-temperature'),
            rotationRate: this._settings.get_boolean('group-rotationrate'),
            voltage: this._settings.get_boolean('group-voltage'),
        });
    }

    // Moves panel selections saved under a former label key to the sensor's
    // stable key (see migrateHotSensors).
    _migrate(selected, rows) {
        const {hot, renames} = migrateHotSensors(selected, rows.filter(isReading));
        if (renames.length > 0)
            this._settings.set_strv('hot-sensors', hot);
        return hot;
    }

    _remember(selected, rows) {
        for (const key of this._known.keys()) {
            if (!selected.includes(key) && key !== AVERAGE_KEY && key !== MAXIMUM_KEY)
                this._known.delete(key);
        }
        const names = fullNames(rows);
        for (const {key, icon} of rows.filter(isReading)) {
            if (selected.includes(key))
                this._known.set(key, {name: names.get(key), icon});
        }
    }

    // The message for a system without readings from lm-sensors, if any.
    _hint(rows) {
        const sensors = this._providers.get(LM_SENSORS);
        if (!sensors?.answered)
            return null;
        if (sensors.missing) {
            return {
                text: _('Please install lm_sensors.\nIf this doesn\'t help, click here to report with your sensors output!'),
                url: `${this._extension.metadata.url}/-/issues`,
            };
        }
        // A reading that failed says nothing about the sensors there are.
        const empty = sensors.data && Object.values(sensors.data).every(readings => readings.length === 0);
        if (empty && rows.length === 0)
            return {text: _('Please run sensors-detect as root.'), url: `${WIKI}/Dependency`};
        return null;
    }

    // The readings on the panel, in the order they were selected in.
    _syncPanel(selected, rows) {
        const byKey = new Map(rows.map(row => [row.key, row]));
        const showIcon = this._settings.get_boolean('show-icon-on-panel');

        for (const [key, item] of this._panelItems) {
            if (!selected.includes(key)) {
                item.icon?.destroy();
                item.label.destroy();
                this._panelItems.delete(key);
            }
        }

        const actors = [];
        for (const key of selected) {
            let item = this._panelItems.get(key);
            if (!item) {
                item = {icon: null, label: new St.Label({y_expand: true, y_align: Clutter.ActorAlign.CENTER})};
                this._panelItems.set(key, item);
            }
            setText(item.label, byKey.get(key)?.value ?? WARNING);
            item.label.set_style_class_name(showIcon ? 'freon-panel-icon-label' : 'freon-panel-no-icon-label');

            if (showIcon) {
                item.icon ??= new St.Icon({style_class: 'system-status-icon'});
                const gicon = this._gicons[this._known.get(key)?.icon] ?? null;
                if (item.icon.gicon !== gicon)
                    item.icon.gicon = gicon;
                actors.push(item.icon);
            } else {
                item.icon?.destroy();
                item.icon = null;
            }
            actors.push(item.label);
        }

        // Something to click on when nothing is selected
        if (selected.length === 0) {
            this._initialIcon ??= new St.Icon({style_class: 'system-status-icon', gicon: this._gicons.initial});
            actors.push(this._initialIcon);
        } else {
            this._initialIcon?.destroy();
            this._initialIcon = null;
        }

        const before = this._panelActors;
        if (before.length === actors.length && before.every((actor, i) => actor === actors[i]))
            return;
        this._panelActors = actors;
        actors.forEach((actor, i) => {
            if (!actor.get_parent())
                this._menuLayout.insert_child_at_index(actor, i);
            else if (this._menuLayout.get_child_at_index(i) !== actor)
                this._menuLayout.set_child_at_index(actor, i);
        });
        this._applySpacing();
    }

    _applySpacing() {
        if (!this._spacing)
            return;
        // Each reading's icon is directly followed by its label.
        const items = this._menuLayout.get_children();
        const pairs = [...this._panelItems.values()]
            .filter(({icon}) => icon)
            .map(({icon, label}) => [icon, label]);
        applySpacing(
            {items, boxes: [this._menuLayout], pairs},
            this._spacing.padding,
            isInVerticalPanel(this._menuLayout));
    }

    _syncMenu(rows, selected, hint) {
        const signature = JSON.stringify([hint, rowsSignature(rows)]);
        if (this._menuSignature !== signature) {
            this._debug('render all menu items');
            this._menuSignature = null;
            this._menuItems = [];
            this.menu.removeAll();
            this._fillMenu(rows, hint);
            this._menuSignature = signature;
        }

        rows.forEach((row, i) => {
            const item = this._menuItems[i];
            if (item instanceof FreonItem)
                item.update(row, selected.includes(row.key));
            else if (item)
                setText(item.label, row.label);
        });
    }

    _fillMenu(rows, hint) {
        if (hint)
            this._addLink(hint.text, hint.url);

        const submenus = new Map();
        for (const row of rows) {
            if (row.type === 'separator') {
                this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                this._menuItems.push(null);
                continue;
            }
            const item = row.type === 'device-heading' ? this._createHeading(row) : this._createItem(row);
            if (row.group && !submenus.has(row.group))
                submenus.set(row.group, this._addSubmenu(row.group));
            (submenus.get(row.group) ?? this.menu).addMenuItem(item);
            this._menuItems.push(item);
        }

        if (rows.length > 0 || hint)
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addLink(_('Go to the Freon wiki'), WIKI);
        const settings = new PopupMenu.PopupMenuItem(_('Sensor Settings'));
        settings.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settings);
    }

    _addLink(text, url) {
        const item = new PopupMenu.PopupMenuItem(text);
        item.connect('activate', () => Util.spawn(['xdg-open', url]));
        this.menu.addMenuItem(item);
    }

    _addSubmenu(group) {
        const [title, icon] = {
            temperature: [_('Temperature'), this._gicons.temperature],
            fan: [_('Rotation Rate'), this._gicons.fan],
            voltage: [_('Voltage'), this._gicons.voltage],
        }[group];
        const submenu = new PopupMenu.PopupSubMenuMenuItem(title, true);
        submenu.icon.gicon = icon;
        this.menu.addMenuItem(submenu);
        return submenu.menu;
    }

    // Non-interactive heading above the readings of one device.
    _createHeading(row) {
        const heading = new PopupMenu.PopupMenuItem(row.label, {
            reactive: false,
            can_focus: false,
            style_class: 'freon-device-heading',
        });
        heading.label.x_align = Clutter.ActorAlign.START;
        heading.label.x_expand = true;
        return heading;
    }

    // A click puts the reading on the panel, or takes it off.
    _createItem(row) {
        const item = new FreonItem(row, this._gicons[row.icon] ?? null);
        item.connect('activate', () => {
            const selected = this._selected();
            this._settings.set_strv('hot-sensors', selected.includes(row.key)
                ? selected.filter(key => key !== row.key)
                : [...selected, row.key]);
        });
        return item;
    }
}

export default class FreonExtension extends Extension {
    enable() {
        const button = new FreonMenuButton(this, this.getSettings());
        // The Shell does not call disable() for an extension that fails to start.
        try {
            const {box, index} = button.wantedPlace;
            Main.panel.addToStatusArea('freonMenu', button, index, box);
            button.start();
        } catch (e) {
            button.destroy();
            throw e;
        }
        this._button = button;
    }

    disable() {
        this._button?.destroy();
        this._button = null;
    }
}
