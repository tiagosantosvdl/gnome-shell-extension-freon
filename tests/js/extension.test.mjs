// The panel button and its menu, extension.js itself, with stand-ins for GNOME
// Shell and for the sensor providers.
import {afterEach, beforeEach, test} from 'node:test';

import FreonExtension from '../../extension/extension.js';
import assert from './assert.mjs';
import {FakeSettings} from './fake-settings.mjs';
import {Actor} from './mocks/actor.mjs';
import {clock} from './mocks/glib.mjs';
import {panel} from './mocks/main.mjs';
import {Ornament, PopupSeparatorMenuItem, PopupSubMenuMenuItem} from './mocks/popup-menu.mjs';
import {providers, reset, spawned} from './mocks/system.mjs';

const CPU = {key: 'k10temp-pci-00c3/Tctl', label: 'Tctl', temp: 41,
    device: {id: 'lm:cpu', kind: 'cpu', name: 'CPU', provider: 'lm-sensors'}};
const GPU = {key: 'amdgpu-pci-0300/edge', label: 'edge', temp: 51,
    device: {id: 'lm:gpu', kind: 'gpu', name: 'AMD GPU', provider: 'lm-sensors'}};
const FANS = [{key: 'x/fan1', label: 'fan1', rpm: 900}, {key: 'x/fan2', label: 'fan2', rpm: 1000}];
const VOLT = {key: 'x/in0', label: 'in0', volt: 1.2};
const ALL = {temp: [CPU], gpu: [GPU], rpm: FANS, volt: [VOLT]};

const QUIET = {'show-battery-stats': false};
let messages = [];
const originals = {};
let extension = null;
let settings = null;

beforeEach(() => {
    reset();
    clock.reset();
    panel.reset();
    messages = [];
    for (const name of ['log', 'warn', 'error']) {
        originals[name] = console[name];
        console[name] = (...parts) => messages.push(parts.map(String).join(' '));
    }
});

afterEach(() => {
    extension?.disable();
    extension = null;
    Object.assign(console, originals);
    assert.equal(clock.pending(), 0, 'nothing runs after disable()');
    assert.equal(settings.handlerCount(), 0, 'no settings handler after disable()');
});

function enable(values = {}) {
    settings = new FakeSettings({...QUIET, ...values});
    extension = new FreonExtension();
    extension.testSettings = settings;
    extension.enable();
}

const button = () => panel.statusArea.freonMenu;
const sensors = () => providers.get('sensorsUtil');
const show = () => clock.advance(0);
function answer(data, options) {
    sensors().answer(data, options);
    show();
}

const isIcon = actor => 'gicon' in actor;
// The panel as text: icons by the end of their file name, labels by their text.
const panelItems = () => button().children[0].children.map(actor => (isIcon(actor)
    ? `<${actor.gicon?.name.match(/([^/]*?)-symbolic/)[1] ?? ''}>` : actor.text));
const panelTexts = () => button().children[0].children.filter(actor => !isIcon(actor)).map(actor => actor.text);

const textOf = item => item.children.filter(child => !isIcon(child)).map(child => child.text).join(' = ');
function* rowsOf(menu) {
    for (const item of menu.items) {
        if (item instanceof PopupSubMenuMenuItem) {
            yield {text: `[${textOf(item)}]`, item};
            for (const {text, item: child} of rowsOf(item.menu))
                yield {text: `  ${text}`, item: child};
        } else {
            yield {text: item instanceof PopupSeparatorMenuItem ? '---' : textOf(item), item};
        }
    }
}
const STATIC = ['---', 'Go to the Freon wiki', 'Sensor Settings'];
// Texts of the menu without the two entries that are always at its end.
function menuTexts() {
    const texts = [...rowsOf(button().menu)].map(({text}) => text);
    assert.deepEqual(texts.slice(-2), STATIC.slice(1));
    return texts.slice(0, -2).at(-1) === '---' ? texts.slice(0, -3) : texts.slice(0, -2);
}
const find = part => {
    const found = [...rowsOf(button().menu)].find(({text}) => text.includes(part));
    assert.ok(found, `${part} is in the menu: ${menuTexts().join(' | ')}`);
    return found.item;
};
const click = part => {
    find(part).activate();
    show();
};
const checked = () => [...rowsOf(button().menu)].filter(({item}) => item.ornament === Ornament.CHECK)
    .map(({text}) => text.trim());

test('the selected readings are on the panel, and all of them in the menu', () => {
    enable({'hot-sensors': [GPU.key, '__average__']});
    assert.deepEqual(panelTexts(), ['⚠', '⚠'], 'before the first answer');
    answer(ALL);
    assert.deepEqual(panelItems(), ['<freon-temperature-gpu>', '51°C', '<freon-temperature-plain>', '46°C']);
    assert.deepEqual(menuTexts(), [
        '[Temperature]', '  CPU = 41°C', '  AMD GPU = 51°C', '---', 'Average = 46°C', 'Maximum = 51°C', '---',
        '[Rotation Rate]', '  fan1 = 900 rpm', '  fan2 = 1000 rpm', '---', 'in0 = +1.20V',
    ]);
    assert.deepEqual(checked(), ['AMD GPU = 51°C', 'Average = 46°C']);
});

test('a click adds a reading to the panel, another one takes it off', () => {
    enable({'hot-sensors': [CPU.key]});
    answer(ALL);
    click('fan2');
    assert.deepEqual(settings.get_strv('hot-sensors'), [CPU.key, 'x/fan2']);
    assert.deepEqual(panelTexts(), ['41°C', '1000 rpm']);
    click('CPU');
    assert.deepEqual(settings.get_strv('hot-sensors'), ['x/fan2']);
    assert.deepEqual(panelItems(), ['<freon-fan>', '1000 rpm']);
    assert.deepEqual(checked(), ['fan2 = 1000 rpm']);
    click('fan2');
    assert.deepEqual(panelItems(), ['<material-gpu-temperature>'], 'something to click on');
    click('in0');
    assert.deepEqual(panelItems(), ['<freon-voltage>', '+1.20V']);
});

test('selected readings that are hidden or missing survive a click', () => {
    enable({'hot-sensors': [CPU.key, 'gone/temp1', 'x/fan1']});
    answer(ALL);
    settings.set('show-temperature', false);
    show();
    assert.deepEqual(panelTexts(), ['⚠', '⚠', '900 rpm']);
    click('fan2');
    assert.deepEqual(settings.get_strv('hot-sensors'), [CPU.key, 'gone/temp1', 'x/fan1', 'x/fan2']);
    settings.set('show-temperature', true);
    show();
    assert.deepEqual(panelTexts(), ['41°C', '⚠', '900 rpm', '1000 rpm']);
});

test('an unavailable reading is in the menu under its last name, to take it off', () => {
    enable({'hot-sensors': [CPU.key, 'gone/temp1']});
    assert.deepEqual(menuTexts(), [], 'not unavailable while nobody has answered');
    answer(ALL);
    assert.deepEqual(menuTexts().slice(-2), ['---', 'gone/temp1 = ⚠']);
    answer({...ALL, temp: []});
    assert.deepEqual(menuTexts().slice(-3), ['---', 'CPU = ⚠', 'gone/temp1 = ⚠']);
    assert.deepEqual(checked(), ['CPU = ⚠', 'gone/temp1 = ⚠']);
    click('gone/temp1');
    assert.deepEqual(settings.get_strv('hot-sensors'), [CPU.key]);
    assert.equal(menuTexts().at(-1), 'CPU = ⚠');
    answer(ALL);
    assert.deepEqual(panelTexts(), ['41°C']);
});

test('readings that failed are not shown as current', () => {
    enable({'hot-sensors': [CPU.key, '__max__']});
    answer(ALL);
    answer(null);
    assert.deepEqual(panelTexts(), ['⚠', '⚠']);
    assert.deepEqual(menuTexts(), ['CPU = ⚠', 'Maximum = ⚠']);
    answer({temp: [CPU], gpu: [{...GPU, failed: true}]});
    assert.deepEqual(panelTexts(), ['41°C', '41°C'], 'the maximum of what is left');
    assert.ok(menuTexts().includes('  AMD GPU = ⚠'));
});

test('average and maximum have a name on a computer without temperatures', () => {
    enable({'hot-sensors': ['__average__', '__max__'], 'show-icon-on-panel': true});
    answer({rpm: FANS});
    assert.deepEqual(menuTexts().slice(-2), ['Average = ⚠', 'Maximum = ⚠']);
    settings.set('hot-sensors', []);
    show();
    settings.set('hot-sensors', ['__average__', '__max__']);
    show();
    assert.deepEqual(menuTexts().slice(-2), ['Average = ⚠', 'Maximum = ⚠'], 'after another selection');
    assert.deepEqual(panelItems(), ['<freon-temperature-plain>', '⚠', '<freon-temperature-plain>', '⚠']);
});

test('the readings are marked for Dash to Panel before they enter the panel', () => {
    const add = panel.addToStatusArea;
    let marked = null;
    panel.addToStatusArea = function (role, indicator, ...rest) {
        marked = indicator.children[0].has_style_class_name('dtp-spacing-managed');
        add.call(this, role, indicator, ...rest);
    };
    try {
        enable();
    } finally {
        panel.addToStatusArea = add;
    }
    assert.equal(marked, true);
});

test('without a valid temperature the average is not available', () => {
    enable({'hot-sensors': ['__average__']});
    answer({gpu: [{...GPU, temp: null}]});
    assert.deepEqual(panelTexts(), ['N/A']);
});

test('settings for units and visible sensors apply at once', () => {
    enable({'hot-sensors': [CPU.key, 'x/fan1']});
    answer(ALL);
    const {refreshed} = sensors();
    settings.set('unit', 1);
    settings.set('show-decimal-value', true);
    settings.set('show-rotationrate-unit', false);
    show();
    assert.deepEqual(panelTexts(), ['105.8°F', '900']);
    settings.set('show-temperature-unit', false);
    settings.set('group-rotationrate', false);
    show();
    assert.deepEqual(panelTexts(), ['105.8', '900']);
    assert.ok(menuTexts().includes('fan1 = 900'), 'not in a submenu');
    assert.equal(sensors().refreshed, refreshed, 'without reading the sensors again');
});

test('icons on the panel go before their reading, and go away with the setting', () => {
    enable({'hot-sensors': ['x/fan1', CPU.key], 'show-icon-on-panel': false});
    answer(ALL);
    assert.deepEqual(panelItems(), ['900 rpm', '41°C']);
    settings.set('show-icon-on-panel', true);
    show();
    assert.deepEqual(panelItems(), ['<freon-fan>', '900 rpm', '<freon-temperature-cpu>', '41°C']);
    settings.set('hot-sensors', [CPU.key, 'x/fan1']);
    show();
    assert.deepEqual(panelItems(), ['<freon-temperature-cpu>', '41°C', '<freon-fan>', '900 rpm'], 'another order');
    settings.set('show-icon-on-panel', false);
    show();
    assert.deepEqual(panelItems(), ['41°C', '900 rpm']);
});

test('a dconf update that changes nothing leaves everything alone', () => {
    enable({'hot-sensors': [CPU.key]});
    answer(ALL);
    const before = [...button().children[0].children];
    const {built} = button().menu;
    const provider = sensors();
    const {refreshed} = provider;
    settings.notifyAll();
    show();
    assert.ok(before.every((actor, i) => actor === button().children[0].children[i]), 'same actors');
    assert.equal(button().menu.built, built, 'same menu');
    assert.ok(sensors() === provider && provider.refreshed === refreshed, 'same provider');
    assert.deepEqual(messages, []);
});

test('an update changes only what is different', () => {
    enable({'hot-sensors': [CPU.key, 'x/fan1']});
    answer(ALL);
    const {built} = button().menu;
    const labels = button().children[0].children.filter(actor => !isIcon(actor));
    const changes = labels.map(label => label.changes);
    answer({...ALL, temp: [{...CPU, temp: 45}]});
    assert.deepEqual(labels.map((label, i) => label.changes - changes[i]), [1, 0]);
    assert.equal(button().menu.built, built, 'no new menu items for other values');
    assert.ok(menuTexts().includes('  CPU = 45°C'));
});

test('an empty menu is not built again and again', () => {
    enable({'hot-sensors': []});
    answer({});
    const {built} = button().menu;
    answer({});
    answer({});
    assert.equal(button().menu.built, built);
});

test('the sensors are read at the interval while a reading is on the panel', () => {
    enable({'hot-sensors': [CPU.key], 'update-time': 10});
    const {refreshed} = sensors();
    clock.advance(30000);
    assert.equal(sensors().refreshed, refreshed + 3);
    settings.set('update-time', 1);
    clock.advance(0);
    const changed = sensors().refreshed;
    clock.advance(5000);
    assert.equal(sensors().refreshed, changed + 5);
});

test('without a reading on the panel they are read only while the menu is open', () => {
    enable({'hot-sensors': []});
    assert.ok(sensors().refreshed > 0, 'once for the first menu');
    answer(ALL);
    let {refreshed} = sensors();
    clock.advance(60000);
    assert.equal(sensors().refreshed, refreshed, 'closed');
    button().menu.open();
    assert.ok(sensors().refreshed > refreshed, 'at once when it opens');
    ({refreshed} = sensors());
    clock.advance(10000);
    assert.equal(sensors().refreshed, refreshed + 2, 'open');
    button().menu.close();
    ({refreshed} = sensors());
    clock.advance(60000);
    assert.equal(sensors().refreshed, refreshed, 'closed again');
});

for (const seconds of [0, -1, 100000]) {
    test(`an interval of ${seconds} seconds does not flood or stop the readings`, () => {
        enable({'hot-sensors': [CPU.key], 'update-time': seconds});
        const {refreshed} = sensors();
        clock.advance(60000);
        const times = sensors().refreshed - refreshed;
        assert.ok(times >= 1 && times <= 60, `${times} times a minute`);
    });
}

test('an exception does not end the updates', () => {
    enable({'hot-sensors': [CPU.key]});
    answer(ALL);
    sensors().throws = true;
    clock.advance(10000);
    sensors().throws = false;
    const {refreshed} = sensors();
    clock.advance(10000);
    assert.equal(sensors().refreshed, refreshed + 2, 'the interval goes on');
    answer({temp: 5});
    assert.ok(messages.length > 0, 'logged');
    answer({...ALL, temp: [{...CPU, temp: 47}]});
    assert.deepEqual(panelTexts(), ['47°C'], 'the display goes on');
    assert.equal(clock.errors.length, 0, 'no timer was ended by an exception');
});

test('providers start and stop with their setting', () => {
    enable({'hot-sensors': [CPU.key]});
    answer(ALL);
    assert.deepEqual([...providers.keys()], ['sensorsUtil']);
    settings.set('use-gpu-nvidia', true);
    show();
    const nvidia = providers.get('nvidiaUtil');
    assert.equal(nvidia.refreshed, 1, 'read at once');
    nvidia.answer({gpu: [{key: 'nvidia/1', label: 'RTX', temp: 60,
        device: {id: 'nvidia:1', kind: 'gpu', name: 'RTX', provider: 'nvidia'}}]});
    show();
    assert.ok(menuTexts().includes('  RTX = 60°C'));
    settings.set('use-gpu-nvidia', false);
    show();
    assert.ok(nvidia.destroyed);
    assert.ok(!menuTexts().includes('  RTX = 60°C'));
    settings.set('freeimpi-selected', 2);
    assert.ok(providers.get('freeipmiUtil'), 'the former pkexec mode reads without pkexec');
    settings.set('freeimpi-selected', 0);
    assert.ok(providers.get('freeipmiUtil').destroyed);
});

test('a reading keeps its key when another source is switched off and on', () => {
    const drive = (temp, provider) => ({disks: [{label: 'Disk', temp,
        device: {id: `${provider}:Disk`, kind: 'drive', name: 'Disk', provider}}]});
    enable({'use-generic-lmsensors': false, 'use-drive-udisks2': true, 'use-drive-smartctl': true,
        'hot-sensors': ['Disk', 'Disk-1']});
    providers.get('udisks2').answer(drive(30, 'udisks2'));
    providers.get('smartctlUtil').answer(drive(40, 'smartctl'));
    show();
    const before = panelTexts();
    assert.deepEqual([...before].sort(), ['30°C', '40°C']);
    settings.set('use-drive-udisks2', false);
    settings.set('use-drive-udisks2', true);
    providers.get('udisks2').answer(drive(30, 'udisks2'));
    show();
    assert.deepEqual(panelTexts(), before);
});

test('a battery alone is shown, without a message about lm-sensors', () => {
    enable({'hot-sensors': ['BAT0 Power'], 'show-battery-stats': true, 'show-power': false});
    answer({});
    const battery = providers.get('batteryUtil');
    battery.answer({battery: [{label: 'BAT0 Power', power: -7.5}]});
    show();
    assert.deepEqual(panelItems(), ['<freon-battery>', '-7.50W']);
    assert.deepEqual(menuTexts(), ['BAT0 Power = -7.50W']);
    battery.answer({battery: [{label: 'BAT0 Power', power: 9}]});
    show();
    assert.deepEqual(panelTexts(), ['+9.00W']);
});

test('the message about lm-sensors fits the problem', () => {
    enable({'hot-sensors': []});
    assert.deepEqual(menuTexts(), [], 'none before the first answer');
    answer(null, {missing: true});
    assert.ok(menuTexts()[0].startsWith('Please install lm_sensors.'));
    find('Please install').activate();
    assert.deepEqual(spawned.pop(), ['xdg-open', 'https://example.org/freon/-/issues']);
    show();
    answer({});
    assert.deepEqual(menuTexts(), ['Please run sensors-detect as root.']);
    answer(ALL);
    assert.ok(!menuTexts().some(text => text.startsWith('Please')));
    settings.set('use-generic-lmsensors', false);
    show();
    assert.deepEqual(menuTexts(), [], 'none when lm-sensors is turned off');
});

test('former label keys move to the stable key once every provider has answered', () => {
    enable({'hot-sensors': ['Tctl', 'x/fan1'], 'use-gpu-nvidia': true});
    answer(ALL);
    assert.deepEqual(settings.get_strv('hot-sensors'), ['Tctl', 'x/fan1'], 'not yet');
    providers.get('nvidiaUtil').answer({});
    show();
    assert.deepEqual(settings.get_strv('hot-sensors'), [CPU.key, 'x/fan1']);
    show();
    assert.deepEqual(panelTexts(), ['41°C', '900 rpm']);
    assert.equal(settings.writes.length, 1);
});

test('names of object properties are names like any other', () => {
    enable({'hot-sensors': ['constructor', '__proto__']});
    answer({rpm: [{label: 'constructor', rpm: 5}, {label: '__proto__', rpm: 6}, {label: 'toString', rpm: 7}]});
    assert.deepEqual(panelTexts(), ['5 rpm', '6 rpm']);
    click('toString');
    assert.deepEqual(panelTexts(), ['5 rpm', '6 rpm', '7 rpm']);
});

test('the button goes to its place, and is left alone there', () => {
    panel._rightBox.add_child(new Actor());
    panel._rightBox.add_child(new Actor());
    enable({'hot-sensors': [], 'position-in-panel': 2, 'panel-box-index': -1});
    const {container} = button();
    assert.equal(panel._rightBox.children.indexOf(container), 2);
    let {moves} = panel._rightBox;
    clock.advance(1000);
    assert.equal(panel._rightBox.moves, moves, 'not taken out for nothing');

    settings.set('position-in-panel', 0);
    assert.ok(container.parent === panel._leftBox);
    settings.set('panel-box-index', 5);
    ({moves} = panel._leftBox);
    settings.set('panel-box-index', 0);
    assert.equal(panel._leftBox.moves, moves, 'alone in the box, any index is its place');
    settings.set('position-in-panel', 1);
    assert.ok(container.parent === panel._centerBox);
});

test('an extension that started later does not keep the place', () => {
    enable({'hot-sensors': [], 'panel-box-index': -1});
    const late = new Actor();
    panel._rightBox.insert_child_at_index(late, -1);
    clock.advance(1000);
    assert.equal(panel._rightBox.children.indexOf(button().container), 1);
});

test('a start that fails leaves nothing behind', () => {
    panel.statusArea.freonMenu = {};
    assert.throws(() => enable({'hot-sensors': [CPU.key]}), /already a status indicator/);
    extension.disable();
    extension = null;
    assert.equal(providers.size, 0, 'no provider was started');
    assert.equal(panel._rightBox.children.length, 0);
});

test('disabling stops everything, and enabling starts again', () => {
    enable({'hot-sensors': [CPU.key]});
    answer(ALL);
    const first = sensors();
    button().menu.open();
    extension.disable();
    assert.ok(first.destroyed);
    assert.equal(clock.pending(), 0);
    assert.equal(panel._rightBox.children.length, 0);
    extension.enable();
    answer(ALL);
    assert.deepEqual(panelTexts(), ['41°C']);
    assert.ok(sensors() !== first);
});

test('disabling at once, before the first timers', () => {
    enable({'hot-sensors': [CPU.key]});
    settings.set('unit', 1);
    extension.disable();
    assert.equal(clock.pending(), 0);
});

test('the settings window opens from the menu', () => {
    enable();
    find('Sensor Settings').activate();
    assert.equal(extension.preferencesOpened, 1);
    find('Go to the Freon wiki').activate();
    assert.equal(spawned.length, 1);
});
