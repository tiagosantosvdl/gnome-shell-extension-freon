// What the sensor programs print, turned into readings. Without GNOME imports,
// so that it can be tested with Node. The programs are not trusted to print
// what they should: anything unexpected is left out.

// A menu with more rows than this cannot be used, and slows down the Shell.
const MAX_READINGS = 500;
const MAX_TEXT = 200;
const MAX_LABEL = 500;
// Each one can be a program that runs at the same time as the others.
const MAX_DEVICES = 100;
// Each one is looked up in sysfs.
const MAX_CHIPS = 500;

// Kinds of readings and the property that holds the value.
const KINDS = {
    temp: 'temp', // Temperatures of anything but graphics cards and drives
    gpu: 'temp',
    disks: 'temp',
    rpm: 'rpm',
    volt: 'volt',
    power: 'power',
    battery: 'power',
};

function text(value) {
    return typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '';
}

function list(value) {
    return Array.isArray(value) ? value.filter(item => item !== null && typeof item === 'object') : [];
}

function parseJson(output, program) {
    let parsed = null;
    try {
        parsed = JSON.parse(output);
    } catch {
        // Reported below.
    }
    if (parsed === null || typeof parsed !== 'object')
        throw new Error(`${program}: the output is not the expected JSON`);
    return parsed;
}

// The usable readings of every kind: named, and with a number as value.
// Temperatures can also be null, for a device that is asleep. `failed` readings
// have no value to check.
export function cleanReadings(data) {
    const clean = {};
    for (const [kind, property] of Object.entries(KINDS)) {
        clean[kind] = (data[kind] ?? [])
            .filter(r => r.label && typeof r.label === 'string' && r.label.length <= MAX_LABEL)
            .filter(r => r.failed || Number.isFinite(r[property]) || (property === 'temp' && r.temp === null))
            .slice(0, MAX_READINGS);
    }
    return clean;
}

// `sensors -j`: an object of chips.
export function parseSensors(output) {
    const chips = parseChips(output);
    if (Object.keys(chips).length > MAX_CHIPS)
        throw new Error(`sensors: more than ${MAX_CHIPS} chips`);
    return chips;
}

// A value that lm-sensors cannot read leaves a hole that is not valid JSON; the
// other values are still good.
// https://github.com/UshakovVasilii/gnome-shell-extension-freon/issues/114
function parseChips(output) {
    if (output.trim() === '')
        return {};
    try {
        return parseJson(output, 'sensors');
    } catch {
        // Without errors, lines with only a separator, and the names in
        // parentheses that lm-sensors prints for values that cannot be read.
        const repaired = output.split('\n')
            .map(line => line.replace(/ERROR: .*/, '').trim())
            .filter(line => line !== '' && line !== ',' && !/^\(.*\),?$/.test(line))
            .join('\n')
            .replace(/(":\s*)[-+]?(?:nan|inf(?:inity)?)\b/gi, '$1null')
            .replace(/,(\s*[}\]])/g, '$1');
        return parseJson(repaired, 'sensors');
    }
}

// `ipmi-sensors --comma-separated-output`: ID,Name,Type,Reading,Units,Event.
// Of several sensors with one name the last one counts.
export function parseIpmiSensors(output) {
    const byName = new Map();
    for (const line of output.split('\n')) {
        const [id, name, , value, unit] = line.split(',');
        if (id !== 'ID' && value !== undefined && value !== 'N/A' && unit !== 'N/A')
            byName.set(text(name), {value: parseFloat(value), unit: text(unit)});
    }

    const readings = {temp: [], rpm: [], volt: []};
    for (const [label, {value, unit}] of byName) {
        if (unit === 'C' || unit === 'C per minute')
            readings.temp.push({label, temp: value});
        else if (unit === 'RPM')
            readings.rpm.push({label, rpm: value});
        else if (unit === 'V')
            readings.volt.push({label, volt: value});
    }
    return readings;
}

// `liquidctl status --json`: a list of devices, each with a list of values.
export function parseLiquidctl(output) {
    const readings = {temp: [], rpm: [], volt: []};
    const kinds = {'°C': 'temp', 'rpm': 'rpm', 'V': 'volt'};
    for (const {description, status} of list(parseJson(output, 'liquidctl'))) {
        // Shorter names: without the manufacturer and the details in parentheses,
        // and without what the unit already says.
        const device = text(description).replace(/(^.+? )|( \(.+)/g, '');
        for (const {key, value, unit} of list(status)) {
            const kind = Object.hasOwn(kinds, unit) ? kinds[unit] : null;
            if (!kind)
                continue;
            const sensor = text(key).replace(/ (temperature|speed|voltage)/, '');
            readings[kind].push({label: `${device} ${sensor}`, device, sensor, [kind]: value});
        }
    }
    return readings;
}

// `/proc/driver/nvidia/gpus/<PCI address>/power`.
export function parseNvidiaPower(contents) {
    return {
        asleep: /^Video Memory:\s*Off/m.test(contents),
        canSleep: /^Runtime D3 status:\s*Enabled/m.test(contents),
    };
}

// `nvidia-smi --query-gpu=name,temperature.gpu --format=csv,noheader`. It can
// print warnings on other lines.
export function parseNvidiaTemperature(output) {
    const match = /^(.+),\s*(\d+|\[?N\/A\]?)\s*$/m.exec(output);
    if (!match || !text(match[1]))
        throw new Error('nvidia-smi: no name and temperature in the output');
    const temp = parseFloat(match[2]);
    return {name: text(match[1]), temp: Number.isFinite(temp) ? temp : null};
}

// `nvidia-smi pmon --count=1`: whether nothing but the display server uses the
// card. A row starts with the number of the card and ends with the name of the
// process, '-' for none.
export function parseNvidiaProcesses(output) {
    const processes = output.split('\n').map(line => line.trim()).filter(line => /^\d/.test(line))
        .map(line => line.split(/\s+/).pop().toLowerCase().replace(/-?server/, ''))
        .filter(name => name !== '-');
    return processes.length === 0 ||
        (processes.length === 1 && ['xorg', 'x', 'x11', 'gnome-shell'].includes(processes[0]));
}

// Device files in the output of a program, without duplicates. A name that is
// not a path could be taken for an option of the program it is passed to.
function devicePaths(names) {
    const paths = names.filter(name => typeof name === 'string' && name.startsWith('/dev/') && name.length <= MAX_TEXT);
    return [...new Set(paths)].slice(0, MAX_DEVICES);
}

// `smartctl --scan -j`.
export function parseSmartctlScan(output) {
    return devicePaths(list(parseJson(output, 'smartctl').devices).map(device => device.name));
}

// `smartctl --info --attributes <device> -j`: the readings of one drive. The
// exit status also tells about old errors of a drive, so it is not checked.
export function parseSmartctl(output, path) {
    const info = parseJson(output, 'smartctl');
    const temp = info.temperature?.current;
    if (typeof temp !== 'number')
        throw new Error(`smartctl: no temperature for ${path}`);
    return [{label: text(info.model_name) || text(info.scsi_model_name) || path, temp}];
}

// `nvme list -o json`: Map from device file to model.
export function parseNvmeList(output) {
    const devices = list(parseJson(output, 'nvme').Devices);
    const models = new Map(devices.map(device => [device.DevicePath, text(device.ModelNumber)]));
    return new Map(devicePaths([...models.keys()]).map(path => [path, models.get(path) || path]));
}

// `nvme smart-log <device> -o json`: the readings of one drive, given in kelvin.
export function parseNvmeSmartLog(output, model, path) {
    const log = parseJson(output, 'nvme');
    const celsius = value => (typeof value === 'number' ? value - 273.15 : NaN);
    if (Object.hasOwn(log, 'temperature_sensor_2')) {
        return [1, 2].map(n => ({
            label: `${model} S${n}`, device: model, sensor: `S${n}`, temp: celsius(log[`temperature_sensor_${n}`]),
        }));
    }
    if (typeof log.temperature !== 'number')
        throw new Error(`nvme: no temperature for ${path}`);
    return [{label: model, temp: celsius(log.temperature)}];
}
