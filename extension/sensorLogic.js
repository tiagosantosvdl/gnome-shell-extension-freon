// Pure helpers without GNOME imports, so they can be unit-tested with Node.

// Average and maximum of the valid (non-negative, numeric) temperatures, null
// when there is none.
export function temperatureStats(temps) {
    let sum = 0;
    let total = 0;
    let max = 0;

    for (const t of temps) {
        if (typeof t !== 'number' || !(t >= 0))
            continue;
        sum += t;
        total++;
        if (t > max)
            max = t;
    }

    return total ? {mean: sum / total, max} : {mean: null, max: null};
}

// Battery power in watts from sysfs readings (strings as read from the files,
// or empty/undefined when missing). Uses power_now, else current_now *
// voltage_now. Negative while discharging. Returns null when unavailable.
export function batteryPower({power_now, current_now, voltage_now, status}) {
    let power = parseFloat(power_now) / 1e6;

    if (!Number.isFinite(power))
        power = (parseFloat(current_now) / 1e6) * (parseFloat(voltage_now) / 1e6);

    if (!Number.isFinite(power))
        return null;

    power = Math.abs(power);
    return (status || '').startsWith('Dis') ? -power : power;
}

// Panel selections used to be stored by label, with duplicates renamed
// `label-N` in discovery order. Sensors that now carry a stable `key` are
// matched by their label only when exactly one keyed sensor has it; ambiguous
// or unknown entries are kept unchanged.
// Returns {hot: new list, renames: [[oldKey, newKey], ...]}.
export function migrateHotSensors(hot, sensors) {
    const present = new Set(sensors.map(s => s.key || s.label));
    const result = [];
    const renames = [];

    for (const old of hot) {
        let target = old;

        if (!present.has(old)) {
            const matches = sensors.filter(s => s.key && s.label === old);
            if (matches.length === 1) {
                target = matches[0].key;
                renames.push([old, target]);
            }
        }

        if (!result.includes(target))
            result.push(target);
    }

    return {hot: result, renames};
}

// ---------------------------------------------------------------------------
// Device naming and menu arrangement.
//
// A device is {id, kind, name, provider}. lm-sensors chips are described from
// kernel facts gathered by sensorsUtil.js (PCI class and vendor, sysfs
// subsystem, drive model); other providers name their own devices (GPU or
// drive model). Only standard kernel drivers are matched by name, and unknown
// chips fall back to their driver name.

// Menu order of device kinds.
const KIND_ORDER = ['cpu', 'gpu', 'memory', 'drive', 'wifi', 'network',
    'motherboard', 'system', 'cooling', 'battery', 'power', 'other'];

const CPU_DRIVERS = /^(k10temp|coretemp|zenpower|cpu_thermal|via_cputemp|fam15h_power)$/;
const GPU_DRIVERS = /^(amdgpu|radeon|nouveau|i915|xe)$/;
const MEMORY_DRIVERS = /^(spd5118|jc42)$/;
const DRIVE_DRIVERS = /^(nvme|drivetemp)$/;
const WIFI_DRIVERS = /^(iwlwifi|mt76|mt79|ath9k|ath1[0-2]k|rtw|mwifiex|brcmfmac)/;
const ETHERNET_DRIVERS = /^(r8169|igc|igb|ixgbe|atlantic|tg3|bnxt|mlx|aqc)/;
const CHIPSET_DRIVERS = /^pch_/;
const MOTHERBOARD_DRIVERS = new RegExp('^(nct\\d|it8\\d|f71|w83|asus|gigabyte|dell_smm|dell_ddv|thinkpad|hp_wmi|hp-wmi|' +
    'applesmc|acer|msi|lenovo|steamdeck)');
const GPU_VENDORS = {'0x1002': 'AMD', '0x8086': 'Intel', '0x10de': 'NVIDIA'};

// Driver part of an lm-sensors chip name ("nvme-pci-0100" -> "nvme").
export function chipDriver(chip) {
    return chip.replace(/-(pci|i2c|isa|acpi|virtual|platform|scsi|mdio|hid|spi|sdio|usb)-.*$/, '');
}

// PCI address of an lm-sensors chip on the PCI bus ("k10temp-pci-00c3" ->
// "0000:00:18.3"), or null. libsensors encodes (domain << 16 | bus << 8 | devfn).
export function chipPciAddress(chip) {
    const match = /-pci-([0-9a-f]+)$/.exec(chip);
    if (!match)
        return null;
    const n = parseInt(match[1], 16);
    const hex = (v, w) => v.toString(16).padStart(w, '0');
    return `${hex(n >>> 16, 4)}:${hex((n >> 8) & 0xff, 2)}:${hex((n >> 3) & 0x1f, 2)}.${n & 7}`;
}

// Kind and base name of an lm-sensors chip from kernel facts:
// {pciClass, vendor, subsystem, model, psType} (all optional strings).
export function classifyChip(chip, facts = {}) {
    const driver = chipDriver(chip);
    const pciClass = (facts.pciClass || '').toLowerCase();
    const subsystem = facts.subsystem || '';
    const model = (facts.model || '').trim();

    if (CPU_DRIVERS.test(driver))
        return {kind: 'cpu', name: 'CPU'};
    if (pciClass.startsWith('0x03') || GPU_DRIVERS.test(driver)) {
        const vendor = GPU_VENDORS[(facts.vendor || '').toLowerCase()];
        return {kind: 'gpu', name: vendor ? `${vendor} GPU` : 'GPU'};
    }
    if (pciClass.startsWith('0x0108') || DRIVE_DRIVERS.test(driver) || subsystem === 'scsi' || subsystem === 'nvme')
        return {kind: 'drive', name: model || 'Drive'};
    if (MEMORY_DRIVERS.test(driver))
        return {kind: 'memory', name: 'Memory'};
    if (pciClass.startsWith('0x0280') || subsystem === 'ieee80211' || WIFI_DRIVERS.test(driver))
        return {kind: 'wifi', name: 'Wi-Fi'};
    if (pciClass.startsWith('0x0200') || ETHERNET_DRIVERS.test(driver))
        return {kind: 'network', name: 'Ethernet'};
    if (/^BAT\d/.test(driver) || (subsystem === 'power_supply' && facts.psType === 'Battery'))
        return {kind: 'battery', name: 'Battery'};
    if (/^ucsi_source_psy/.test(driver))
        return {kind: 'power', name: 'USB-C'};
    if (subsystem === 'power_supply')
        return {kind: 'power', name: facts.psType === 'Mains' ? 'AC adapter' : 'Power supply'};
    if (driver === 'acpitz' || subsystem === 'thermal')
        return {kind: 'system', name: 'System'};
    if (CHIPSET_DRIVERS.test(driver))
        return {kind: 'motherboard', name: 'Chipset'};
    if (MOTHERBOARD_DRIVERS.test(driver))
        return {kind: 'motherboard', name: 'Motherboard'};
    return {kind: 'other', name: driver};
}

const byNatural = (a, b) => a.localeCompare(b, undefined, {numeric: true});

// Number devices that would otherwise share a name ("Memory 1", "Memory 2"),
// in a stable order (by id). Mutates and returns the devices.
function numberDuplicates(devices) {
    const byName = new Map();
    for (const d of devices) {
        if (!byName.has(d.name))
            byName.set(d.name, []);
        byName.get(d.name).push(d);
    }
    for (const [name, same] of byName) {
        if (same.length < 2)
            continue;
        same.sort((a, b) => byNatural(a.id, b.id));
        same.forEach((d, i) => {
            d.baseName = name;
            d.name = `${name} ${i + 1}`;
        });
    }
    return devices;
}

// Devices of lm-sensors chips: Map chip -> device. factsOf(chip) returns facts.
export function describeChips(chips, factsOf = () => ({})) {
    const devices = new Map();
    for (const chip of chips) {
        const {kind, name} = classifyChip(chip, factsOf(chip));
        devices.set(chip, {id: 'lm:' + chip, kind, name, provider: 'lm-sensors'});
    }
    numberDuplicates([...devices.values()]);
    return devices;
}

// Parse `sensors -j` output (moved from sensorsUtil.js, same filtering).
// Each reading carries a stable key "<chip>/<feature>" and its chip's device.
export function parseSensorsData(data, sensorFilter, sensorType, sensorFamily, devices = new Map()) {
    const sensors = [];
    if (!data)
        return sensors;

    const tempType = sensorType === 'temp';
    const powerType = sensorType === 'power';
    const gpuFilter = /(radeon|amdgpu|nouveau)/;
    const gpuFamily = sensorFamily === 'gpu';
    const diskFilter = /(drivetemp|nvme)/;
    const diskFamily = sensorFamily === 'disk';

    for (const chipset in data) {
        if (!Object.prototype.hasOwnProperty.call(data, chipset))
            continue;
        if (gpuFamily !== gpuFilter.test(chipset) && (tempType || powerType))
            continue;
        if (diskFamily !== diskFilter.test(chipset) && tempType)
            continue;

        const chipsetSensors = data[chipset];
        for (const sensor in chipsetSensors) {
            const fields = chipsetSensors[sensor];
            if (!fields || typeof fields !== 'object')
                continue;
            for (const key in fields) {
                if (sensorFilter.test(key)) {
                    const feature = {
                        key: chipset + '/' + sensor,
                        label: sensor,
                        [sensorType]: parseFloat(fields[key]),
                    };
                    if (devices.has(chipset))
                        feature.device = devices.get(chipset);
                    sensors.push(feature);
                    break;
                }
            }
        }
    }
    return sensors;
}

// Give readings from a provider without device information a device:
// `reading.device` (a name string) or else its label names the device.
export function assignDevices(readings, provider, kind) {
    return readings.map(r => {
        if (r.device && typeof r.device === 'object')
            return r;
        const name = r.device || r.displayName || r.label;
        return {...r, device: {id: provider + ':' + name, kind, name, provider}};
    });
}

// Device kinds with their own temperature icon
// (icons/freon-temperature-<kind>-symbolic.svg, see scripts/generate-icons.py).
// Other kinds use the plain thermometer.
export const KINDS_WITH_ICON = ['cpu', 'gpu', 'memory', 'drive', 'wifi', 'network',
    'motherboard', 'system', 'cooling'];

export function temperatureIcon(kind) {
    return KINDS_WITH_ICON.includes(kind) ? 'temperature-' + kind : 'temperature';
}

// Arrange temperature rows by device. Each entry has a `device`; `sensor` is
// its name within the device (defaults to `label`). Returns the rows in menu
// order: a device with one reading is one row named after the device; a device
// with several gets a 'device-heading' row followed by its readings.
// The same drive reported by another provider is merged into it by model,
// with the extra rows labelled by provider.
export function arrangeTemperatures(entries) {
    const groups = [];
    const byId = new Map();
    for (const e of entries) {
        let group = byId.get(e.device.id);
        if (!group) {
            group = {device: {...e.device}, entries: [], extra: new Set()};
            byId.set(e.device.id, group);
            groups.push(group);
        }
        group.entries.push(e);
    }

    // Merge drives reported again by another provider. Prefer the single
    // lm-sensors drive of that model; never guess between several.
    const merged = new Set();
    for (const group of groups) {
        const d = group.device;
        if (d.kind !== 'drive' || d.provider === 'lm-sensors')
            continue;
        // Match on the model, before any numbering of identical models.
        const pool = groups.filter(g => g !== group && !merged.has(g) && g.device.kind === 'drive' &&
            (g.device.baseName || g.device.name) === d.name && g.device.provider !== d.provider);
        const lm = pool.filter(g => g.device.provider === 'lm-sensors');
        const target = lm.length ? (lm.length === 1 ? lm[0] : null)
            : (pool.length === 1 ? pool[0] : null);
        if (!target) {
            // Ambiguous: keep it separate, but say where it comes from.
            if (pool.length)
                d.name += ` (${d.provider})`;
            continue;
        }
        for (const e of group.entries) {
            target.entries.push(e);
            target.extra.add(e);
        }
        merged.add(group);
    }

    const visible = groups.filter(g => !merged.has(g));
    numberDuplicates(visible.map(g => g.device));
    visible.sort((a, b) => (KIND_ORDER.indexOf(a.device.kind) - KIND_ORDER.indexOf(b.device.kind)) ||
        byNatural(a.device.name, b.device.name));

    const rows = [];
    for (const group of visible) {
        const d = group.device;
        const icon = temperatureIcon(d.kind);
        if (group.entries.length === 1) {
            rows.push({...group.entries[0], icon, displayName: d.name});
            continue;
        }
        rows.push({type: 'device-heading', key: 'device:' + d.id, label: d.name, icon});
        for (const e of group.entries) {
            const sensor = e.sensor || e.label;
            const displayName = group.extra.has(e)
                ? e.device.provider + (e.sensor ? ' ' + e.sensor : '')
                : sensor;
            rows.push({...e, icon, displayName, grouped: true});
        }
    }
    return rows;
}

// Wraps a 'changed::<key>' handler so that it runs only when the key's value
// differs from the last one seen. `dconf update` notifies every key of every
// schema in running sessions without changing a value.
export function onValueChange(settings, key, callback) {
    let last = settings.get_value(key);

    return (...args) => {
        const value = settings.get_value(key);
        if (value.equal(last))
            return;
        last = value;
        callback(...args);
    };
}
