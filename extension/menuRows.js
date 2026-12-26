// The rows of the menu, made from the readings of the providers. Without GNOME
// imports, so that it can be tested with Node.
//
// A row is {type, key, label, displayName, icon, value, grouped, group}. `key`
// identifies a reading in the 'hot-sensors' setting; names never do.

import {arrangeTemperatures, temperatureStats} from './sensorLogic.js';

export const AVERAGE_KEY = '__average__';
export const MAXIMUM_KEY = '__max__';
export const WARNING = '\u26a0'; // ⚠

const byLabel = (a, b) => a.label.localeCompare(b.label, undefined, {numeric: true});

// Readings that can be selected for the panel.
export const isReading = row => row.type !== 'separator' && row.type !== 'device-heading';

// `show` tells which kinds of sensors to include; the readings of a battery
// have a setting of their own, which starts and stops their provider.
export function collectReadings(sources, show) {
    const all = kind => sources.flatMap(data => data?.[kind] ?? []);
    const shown = (wanted, kind) => (wanted ? all(kind) : []);
    return {
        temps: [
            ...shown(show.temperature, 'gpu'),
            ...shown(show.temperature, 'temp').sort(byLabel),
            ...shown(show.temperature, 'disks').sort(byLabel),
        ],
        fans: shown(show.rotationRate, 'rpm').sort(byLabel),
        voltages: shown(show.voltage, 'volt').sort(byLabel),
        powers: [...shown(show.power, 'power'), ...all('battery')].sort(byLabel),
    };
}

// `options`: {fahrenheit, decimals, temperatureUnit, fanUnit, voltageUnit,
// powerUnit}; the last three are the texts to add, empty for none.
export function valueFormatter(options) {
    const signed = value => (value >= 0 ? '+' : '') + value.toFixed(2);
    return {
        temperature(celsius) {
            if (celsius === null)
                return 'N/A';
            const value = options.fahrenheit ? celsius * 9 / 5 + 32 : celsius;
            const unit = options.fahrenheit ? '\u00b0F' : '\u00b0C';
            return value.toFixed(options.decimals ? 1 : 0) + (options.temperatureUnit ? unit : '');
        },
        fan: rpm => Math.trunc(rpm) + options.fanUnit,
        voltage: volt => signed(volt) + options.voltageUnit,
        power: watt => signed(watt) + options.powerUnit,
    };
}

// Readings without a key are identified by their label. Two of them with the
// same label are told apart by a number, in the order of the rows.
function addKeys(rows) {
    const taken = new Set();
    for (const row of rows.filter(isReading)) {
        if (row.type === 'average' || row.type === 'maximum')
            continue;
        if (!row.key) {
            let label = row.label;
            for (let i = 1; taken.has(label); i++)
                label = `${row.label}-${i}`;
            if (label !== row.label) {
                row.displayName ||= row.label;
                row.label = label;
            }
            row.key = label;
        }
        taken.add(row.key);
    }
    return rows;
}

// `names`: the translated names {average, maximum}.
export function readingRows({temps, fans, voltages, powers}, format, names) {
    const value = (reading, text) => (reading.failed ? WARNING : text());
    // "<device> <label>" for readings with a described device, e.g. "AMD GPU PPT".
    const deviceLabel = ({device, label}) => (device?.name ? `${device.name} ${label}` : undefined);

    const rows = arrangeTemperatures(temps).map(row => {
        if (row.type === 'device-heading')
            return row;
        return {
            type: 'temperature',
            key: row.key,
            label: row.label,
            displayName: row.displayName,
            icon: row.icon,
            grouped: row.grouped ?? false,
            value: value(row, () => format.temperature(row.temp)),
        };
    });

    if (temps.length > 0) {
        const {mean, max} = temperatureStats(temps.filter(reading => !reading.failed).map(reading => reading.temp));
        rows.push(
            {type: 'separator'},
            {type: 'average', key: AVERAGE_KEY, label: names.average, icon: 'temperature', value: format.temperature(mean)},
            {type: 'maximum', key: MAXIMUM_KEY, label: names.maximum, icon: 'temperature', value: format.temperature(max)});
        if (fans.length > 0 || voltages.length > 0)
            rows.push({type: 'separator'});
    }

    for (const fan of fans) {
        rows.push({
            type: 'fan', key: fan.key, label: fan.label, displayName: deviceLabel(fan), icon: 'fan',
            value: value(fan, () => format.fan(fan.rpm)),
        });
    }
    if (fans.length > 0 && voltages.length > 0)
        rows.push({type: 'separator'});
    for (const voltage of voltages) {
        rows.push({
            type: 'voltage', key: voltage.key, label: voltage.label, displayName: deviceLabel(voltage), icon: 'voltage',
            value: value(voltage, () => format.voltage(voltage.volt)),
        });
    }
    for (const power of powers) {
        rows.push({
            type: 'power', key: power.key, label: power.label, displayName: deviceLabel(power),
            icon: power.label.startsWith('BAT') ? 'battery' : 'power',
            value: value(power, () => format.power(power.power)),
        });
    }
    return addKeys(rows);
}

// Name of every reading on its own, away from the heading above it.
export function fullNames(rows) {
    const names = new Map();
    let heading = '';
    for (const row of rows) {
        if (row.type === 'device-heading') {
            heading = row.label;
        } else if (isReading(row)) {
            const name = row.displayName || row.label;
            names.set(row.key, row.grouped ? `${heading} ${name}` : name);
        }
    }
    return names;
}

// Selected readings that no provider gives now, so that they can be taken off
// the panel. `known` holds the {name, icon} they had when they were last seen.
export function unavailableRows(selected, rows, known) {
    const present = new Set(rows.map(row => row.key));
    const missing = selected.filter(key => !present.has(key)).map(key => ({
        type: 'unavailable', key, label: known.get(key)?.name ?? key, icon: known.get(key)?.icon, value: WARNING,
    }));
    return missing.length > 0 && rows.length > 0 ? [{type: 'separator'}, ...missing] : missing;
}

// Sets the submenu each row belongs to, if any. A single fan or voltage does
// not get one.
export function groupRows(rows, wanted) {
    const several = type => rows.filter(row => row.type === type).length > 1;
    const groups = {
        'temperature': wanted.temperature,
        'device-heading': wanted.temperature,
        'fan': wanted.rotationRate && several('fan'),
        'voltage': wanted.voltage && several('voltage'),
    };
    const names = {'device-heading': 'temperature'};
    return rows.map(row => ({...row, group: groups[row.type] ? names[row.type] ?? row.type : null}));
}

// Changes when the menu needs other rows, and not when only names or values change.
export function rowsSignature(rows) {
    return JSON.stringify(rows.map(({type, key, icon, grouped, group}) => [type, key, icon, grouped, group]));
}
