// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Titles without _() are names of programs.
export default class FreonPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(1010, 800);
        this._settings = this.getSettings();
        // The settings live as long as the window, not as long as the process.
        window.connect('close-request', () => {
            this._settings = null;
            return false;
        });

        const grid = new Gtk.Grid({
            column_homogeneous: true,
            column_spacing: 10,
            row_homogeneous: false,
        });
        grid.attach(this._createDisplayOptions(), 0, 0, 1, 12);
        grid.attach(this._createGenericProviders(), 1, 0, 1, 4);
        grid.attach(this._createGpuProviders(), 1, 4, 1, 4);
        grid.attach(this._createDriveProviders(), 1, 8, 1, 4);
        grid.attach(this._createShowSensors(), 2, 0, 1, 6);
        grid.attach(this._createGrouping(), 2, 6, 1, 4);

        const group = new Adw.PreferencesGroup({hexpand: true, vexpand: true});
        group.add(grid);
        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'dialog-information-symbolic',
        });
        page.add(group);
        window.add(page);
    }

    _createDisplayOptions() {
        const group = this._createGroup(_('Display Options'));
        this._addSpin(group, _('Sensor Polling Interval'), 'update-time', 1, 60);
        this._addCombo(group, _('Panel Position'), 'position-in-panel', [_('Left'), _('Center'), _('Right')]);
        this._addSpin(group, _('Index on Panel'), 'panel-box-index', -1, 25);
        this._addSwitch(group, _('Show Icon on Panel'), 'show-icon-on-panel');
        this._addCombo(group, _('Temperature Unit'), 'unit', ['\u00b0C', '\u00b0F']);
        this._addSwitch(group, _('Show Temperature Unit'), 'show-temperature-unit');
        this._addSwitch(group, _('Show Rotation Rate Unit'), 'show-rotationrate-unit');
        this._addSwitch(group, _('Show Voltage Unit'), 'show-voltage-unit');
        this._addSwitch(group, _('Show Power Unit'), 'show-power-unit');
        this._addSwitch(group, _('Show Decimal Values'), 'show-decimal-value',
            _('Show additional digits after decimal point'));
        return group;
    }

    _createGenericProviders() {
        const group = this._createGroup(_('Generic Sensor Providers'));
        this._addSwitch(group, 'lm-sensors', 'use-generic-lmsensors', _('Read sensors from lm-sensors'));
        this._addSwitch(group, 'liquidctl', 'use-generic-liquidctl', _('Read sensors from liquidctl (v1.7.0+)'));
        this._addFreeipmi(group);
        return group;
    }

    _createGpuProviders() {
        const group = this._createGroup(_('GPU Sensor Providers'));
        this._addSwitch(group, 'NVIDIA', 'use-gpu-nvidia');
        return group;
    }

    _createDriveProviders() {
        const group = this._createGroup(_('Drive Sensor Providers'));
        this._addSwitch(group, 'UDisks2', 'use-drive-udisks2');
        this._addSwitch(group, 'smartctl', 'use-drive-smartctl',
            _('Read drive sensors using smartctl from smartmontools'));
        this._addSwitch(group, 'nvme-cli', 'use-drive-nvmecli');
        return group;
    }

    _createShowSensors() {
        const group = this._createGroup(_('Show Sensors'));
        this._addSwitch(group, _('Temperature'), 'show-temperature');
        this._addSwitch(group, _('Rotation Rate'), 'show-rotationrate');
        this._addSwitch(group, _('Voltage'), 'show-voltage');
        this._addSwitch(group, _('Power'), 'show-power');
        this._addSwitch(group, _('Battery'), 'show-battery-stats');
        return group;
    }

    _createGrouping() {
        const group = this._createGroup(_('Group Items'));
        group.description = _('Show sensors of the same type in a submenu');
        this._addSwitch(group, _('Temperature'), 'group-temperature');
        this._addSwitch(group, _('Rotation Rate'), 'group-rotationrate');
        this._addSwitch(group, _('Voltage'), 'group-voltage');
        return group;
    }

    _createGroup(title) {
        return new Adw.PreferencesGroup({title, width_request: 320});
    }

    _addSwitch(group, title, key, subtitle = '') {
        const row = new Adw.SwitchRow({title, subtitle});
        this._settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    _addSpin(group, title, key, lower, upper) {
        const row = new Adw.SpinRow({
            title,
            adjustment: new Gtk.Adjustment({lower, upper, step_increment: 1}),
        });
        this._settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    _addCombo(group, title, key, strings) {
        const row = new Adw.ComboRow({title, model: new Gtk.StringList({strings})});
        this._settings.bind(key, row, 'selected', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    // The setting is a number: 0 is off, 1 on. 2 was on through pkexec, which
    // no longer exists; it counts as on.
    _addFreeipmi(group) {
        const key = 'freeimpi-selected';
        const settings = this._settings;
        const enabled = () => settings.get_int(key) !== 0;
        const row = new Adw.SwitchRow({
            title: 'FreeIPMI',
            subtitle: _('Read sensors using ipmi-sensors from FreeIPMI'),
            active: enabled(),
        });
        row.connect('notify::active', () => {
            if (row.active !== enabled())
                settings.set_int(key, row.active ? 1 : 0);
        });
        settings.connect(`changed::${key}`, () => {
            row.active = enabled();
        });
        group.add(row);
    }
}
