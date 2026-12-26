// Run through preferences_test.py: the settings window in a private GTK display
// with memory settings. Its copy of prefs.js marks every translated text.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import 'gi://Gtk?version=4.0';

import FreonPreferences from '../extension/prefs.js';

// Names of programs and units, the same in every language.
const NAMES = ['lm-sensors', 'liquidctl', 'FreeIPMI', 'NVIDIA', 'UDisks2', 'smartctl', 'nvme-cli', '\u00b0C', '\u00b0F'];

function equal(actual, expected, message) {
    const [a, b] = [actual, expected].map(value => JSON.stringify(value));
    if (a !== b)
        throw new Error(`${message}: ${a} instead of ${b}`);
}

function* widgets(root) {
    yield root;
    for (let child = root.get_first_child(); child; child = child.get_next_sibling())
        yield* widgets(child);
}

function settle() {
    let waiting = true;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
        waiting = false;
        return GLib.SOURCE_REMOVE;
    });
    while (waiting)
        GLib.MainContext.default().iteration(true);
}

Adw.init();
const directory = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('extension/schemas').get_path();
const source = Gio.SettingsSchemaSource.new_from_directory(directory, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: source.lookup('org.gnome.shell.extensions.freon', false)});
settings.set_int('freeimpi-selected', 2);
settings.set_int('position-in-panel', 1);

const preferences = new FreonPreferences();
preferences.getSettings = () => settings;
const window = new Adw.PreferencesWindow();
preferences.fillPreferencesWindow(window);
window.present();
settle();

const rows = [...widgets(window)].filter(widget => widget instanceof Adw.PreferencesRow && widget.title);
const plain = text => text.replace(/^«(.*)»$/, '$1');
const row = (title, index = 0) => rows.filter(r => plain(r.title) === title)[index];

// Every text is translatable, or a name
const texts = [
    ...rows.flatMap(r => [r.title, r.subtitle ?? '']),
    ...rows.filter(r => r instanceof Adw.ComboRow).flatMap(r =>
        Array.from({length: r.model.get_n_items()}, (_, i) => r.model.get_string(i))),
    ...[...widgets(window)].filter(widget => widget instanceof Adw.PreferencesGroup).flatMap(g => [g.title, g.description ?? '']),
].filter(text => text && !NAMES.includes(text));
equal(texts.filter(text => !/^«.*»$/.test(text)), [], 'texts without a translation');
equal(texts.length > 25, true, 'texts were found');

// Read by version 63, which stays in memory until the next login after an
// update: a missing key would stop it at the next unlock
const VERSION_63 = ['use-gpu-bumblebeenvidia', 'use-gpu-aticonfig', 'use-drive-hddtemp'];
equal(VERSION_63.filter(key => !settings.settings_schema.has_key(key)), [], 'missing settings of version 63');

// Every other key of the schema has a row, except those of the menu and for debugging
const ELSEWHERE = ['hot-sensors', 'debug', ...VERSION_63];
const seen = new Map(rows.map(r => [r, r.active ?? r.value ?? r.selected]));
const changedRow = (key, change) => {
    const before = new Map(rows.map(r => [r, r.active ?? r.value ?? r.selected]));
    change();
    settle();
    const changed = rows.filter(r => (r.active ?? r.value ?? r.selected) !== before.get(r));
    equal(changed.length, 1, `rows that follow ${key}`);
    return changed[0];
};
const keys = settings.settings_schema.list_keys().filter(key => !ELSEWHERE.includes(key));
const used = new Set();
for (const key of keys) {
    const type = settings.get_value(key).get_type_string();
    const other = {b: () => new GLib.Variant('b', !settings.get_boolean(key)),
        i: () => new GLib.Variant('i', key === 'freeimpi-selected' ? 0 : settings.get_int(key) === 1 ? 0 : 1)}[type]();
    if (key === 'update-time')
        settings.set_int(key, 30);
    settle();
    used.add(changedRow(key, () => settings.set_value(key, other)));
}
equal(used.size, rows.length, 'every row has its own setting');
equal(seen.size, rows.length, 'rows');

// FreeIPMI: a number in the settings, a switch in the window
const freeipmi = row('FreeIPMI');
equal(seen.get(freeipmi), true, 'the former pkexec mode is on');
for (const [value, active] of [[2, true], [0, false], [1, true]]) {
    settings.set_int('freeimpi-selected', value);
    settle();
    equal([freeipmi.active, settings.get_int('freeimpi-selected')], [active, value], `value ${value} is shown and kept`);
}
freeipmi.active = false;
equal(settings.get_int('freeimpi-selected'), 0, 'switched off');
freeipmi.active = true;
equal(settings.get_int('freeimpi-selected'), 1, 'switched on');

const position = row('Panel Position');
position.selected = 2;
equal(settings.get_int('position-in-panel'), 2, 'the position');
const interval = row('Sensor Polling Interval');
interval.value = 60;
equal(settings.get_int('update-time'), 60, 'the interval');
equal([interval.adjustment.lower, interval.adjustment.upper], [1, 60], 'the range of the schema');
equal(settings.set_int('update-time', 0), false, 'an interval of 0 is refused');

window.close();
settle();
print('Preferences checks passed');
