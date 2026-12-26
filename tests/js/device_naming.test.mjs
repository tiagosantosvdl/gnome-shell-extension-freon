// Device naming and menu arrangement across typical hardware:
// `python3 tests/js_test.py`.
//
// Fixtures follow the shape of `sensors -A -j` output and of the kernel facts
// sensorsUtil.js reads from sysfs (PCI class/vendor, subsystem, drive model).
// Expected menus are written from what a user should see.
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

import * as L from '../../extension/sensorLogic.js';
import assert from './assert.mjs';

const TEMP = /^temp\d+_input/;

// Builds the temperature menu the way extension.js does: GPU, generic and
// drive readings from lm-sensors, then other providers, arranged by device.
function menu({sensors = {}, facts = {}, gpus = [], drives = []}) {
    const devices = L.describeChips(Object.keys(sensors).sort(), chip => facts[chip] || {});
    const lm = family => L.parseSensorsData(sensors, TEMP, 'temp', family, devices);
    const temps = [...lm('gpu'), ...gpus, ...lm('generic'), ...lm('disk'), ...drives];
    return L.arrangeTemperatures(temps).map(r => r.type === 'device-heading' ? '# ' + r.label : r.displayName);
}

const t = v => ({temp1_input: v});
const feature = (field, v) => ({[field]: v});

test('PCI addresses decode the libsensors encoding', () => {
    assert.equal(L.chipPciAddress('k10temp-pci-00c3'), '0000:00:18.3');
    assert.equal(L.chipPciAddress('amdgpu-pci-6600'), '0000:66:00.0');
    assert.equal(L.chipPciAddress('nvme-pci-0100'), '0000:01:00.0');
    assert.equal(L.chipPciAddress('nvme-pci-10100'), '0001:01:00.0');
    assert.equal(L.chipPciAddress('coretemp-isa-0000'), null);
    assert.equal(L.chipDriver('ucsi_source_psy_USBC000:001-isa-0000'), 'ucsi_source_psy_USBC000:001');
    assert.equal(L.chipDriver('r8169_0_500:00-mdio-0'), 'r8169_0_500:00');
});

test('AMD laptop (reported machine)', () => {
    const rows = menu({
        sensors: {
            'k10temp-pci-00c3': {Adapter: 'PCI adapter', Tctl: t(46)},
            'amdgpu-pci-6600': {Adapter: 'PCI adapter', edge: t(42), PPT: {power1_average: 7.25}},
            'spd5118-i2c-19-50': {Adapter: 'SMBus PIIX4 adapter port 0 at 0b00', temp1: t(48)},
            'spd5118-i2c-19-51': {Adapter: 'SMBus PIIX4 adapter port 0 at 0b00', temp1: t(48)},
            'mt7921_phy0-pci-0400': {Adapter: 'PCI adapter', temp1: t(42)},
            'acpitz-acpi-0': {Adapter: 'ACPI interface', temp1: t(46), temp2: {temp2_input: 46}},
            'nvme-pci-0500': {Adapter: 'PCI adapter', Composite: feature('temp1_input', 36),
                'Sensor 1': feature('temp2_input', 40), 'Sensor 2': feature('temp3_input', 36)},
            'nvme-pci-0100': {Adapter: 'PCI adapter', Composite: feature('temp1_input', 32),
                'Sensor 1': feature('temp2_input', 32)},
            'BAT0-acpi-0': {Adapter: 'ACPI interface', in0: {in0_input: 16.8}},
        },
        facts: {
            'k10temp-pci-00c3': {pciClass: '0x060000', vendor: '0x1022'},
            'amdgpu-pci-6600': {pciClass: '0x030000', vendor: '0x1002'},
            'mt7921_phy0-pci-0400': {pciClass: '0x028000', vendor: '0x14c3'},
            'acpitz-acpi-0': {subsystem: 'thermal'},
            'nvme-pci-0500': {pciClass: '0x010802', vendor: '0x144d', model: 'Samsung SSD 990 EVO Plus 1TB'},
            'nvme-pci-0100': {pciClass: '0x010802', vendor: '0x1987', model: 'SSDPR-PX600-2K0-80'},
            'BAT0-acpi-0': {subsystem: 'power_supply', psType: 'Battery'},
        },
    });
    assert.deepEqual(rows, [
        'CPU',
        'AMD GPU',
        'Memory 1',
        'Memory 2',
        '# Samsung SSD 990 EVO Plus 1TB', 'Composite', 'Sensor 1', 'Sensor 2',
        '# SSDPR-PX600-2K0-80', 'Composite', 'Sensor 1',
        'Wi-Fi',
        '# System', 'temp1', 'temp2',
    ]);
});

test('Intel ThinkPad', () => {
    const rows = menu({
        sensors: {
            'coretemp-isa-0000': {Adapter: 'ISA adapter', 'Package id 0': t(55), 'Core 0': {temp2_input: 50}, 'Core 4': {temp6_input: 52}},
            'thinkpad-isa-0000': {Adapter: 'ISA adapter', fan1: {fan1_input: 2400}, CPU: t(55), GPU: {temp2_input: 0}},
            'acpitz-acpi-0': {Adapter: 'ACPI interface', temp1: t(50)},
            'nvme-pci-0400': {Adapter: 'PCI adapter', Composite: t(38), 'Sensor 1': {temp2_input: 40}},
            'iwlwifi_1-virtual-0': {Adapter: 'Virtual device', temp1: t(41)},
            'pch_alderlake-virtual-0': {Adapter: 'Virtual device', temp1: t(47)},
            'BAT0-acpi-0': {Adapter: 'ACPI interface', in0: {in0_input: 17.2}},
        },
        facts: {
            'coretemp-isa-0000': {subsystem: 'platform'},
            'thinkpad-isa-0000': {subsystem: 'platform'},
            'acpitz-acpi-0': {subsystem: 'thermal'},
            'nvme-pci-0400': {pciClass: '0x010802', vendor: '0x144d', model: 'SAMSUNG MZVL2512HCJQ-00BL7'},
        },
    });
    assert.deepEqual(rows, [
        '# CPU', 'Package id 0', 'Core 0', 'Core 4',
        '# SAMSUNG MZVL2512HCJQ-00BL7', 'Composite', 'Sensor 1',
        'Wi-Fi',
        'Chipset',
        '# Motherboard', 'CPU', 'GPU',
        'System',
    ]);
});

test('AMD desktop with Super I/O, SATA drives, Ethernet and four DIMMs', () => {
    const sensors = {
        'k10temp-pci-00c3': {Adapter: 'PCI adapter', Tctl: t(62), Tccd1: {temp3_input: 58}, Tccd2: {temp4_input: 55}},
        'nct6798-isa-0290': {Adapter: 'ISA adapter', SYSTIN: t(34), CPUTIN: {temp2_input: 40}, AUXTIN0: {temp3_input: 30},
            fan1: {fan1_input: 900}, in0: {in0_input: 1.1}},
        'amdgpu-pci-0300': {Adapter: 'PCI adapter', edge: t(48), junction: {temp2_input: 55}, mem: {temp3_input: 60},
            PPT: {power1_average: 35}, fan1: {fan1_input: 0}},
        'nvme-pci-0100': {Adapter: 'PCI adapter', Composite: t(41)},
        'drivetemp-scsi-0-0': {Adapter: 'SCSI adapter', temp1: t(33)},
        'drivetemp-scsi-1-0': {Adapter: 'SCSI adapter', temp1: t(35)},
        'r8169_0_500:00-mdio-0': {Adapter: 'MDIO adapter', temp1: t(45)},
        'spd5118-i2c-1-50': {Adapter: 'SMBus', temp1: t(40)},
        'spd5118-i2c-1-51': {Adapter: 'SMBus', temp1: t(41)},
        'spd5118-i2c-1-52': {Adapter: 'SMBus', temp1: t(42)},
        'spd5118-i2c-1-53': {Adapter: 'SMBus', temp1: t(43)},
    };
    const facts = {
        'k10temp-pci-00c3': {pciClass: '0x060000', vendor: '0x1022'},
        'amdgpu-pci-0300': {pciClass: '0x030000', vendor: '0x1002'},
        'nvme-pci-0100': {pciClass: '0x010802', vendor: '0x15b7', model: 'WD_BLACK SN850X 2000GB'},
        // Two drivetemp hwmons share a name, so sysfs cannot tell them apart:
        // no model is claimed for either.
        'nct6798-isa-0290': {subsystem: 'platform'},
    };
    assert.deepEqual(menu({sensors, facts}), [
        '# CPU', 'Tctl', 'Tccd1', 'Tccd2',
        '# AMD GPU', 'edge', 'junction', 'mem',
        'Memory 1', 'Memory 2', 'Memory 3', 'Memory 4',
        'Drive 1', 'Drive 2', 'WD_BLACK SN850X 2000GB',
        'Ethernet',
        '# Motherboard', 'SYSTIN', 'CPUTIN', 'AUXTIN0',
    ]);

    // Fans, voltages and power carry the device name.
    const devices = L.describeChips(Object.keys(sensors).sort(), chip => facts[chip] || {});
    const label = r => r.device.name + ' ' + r.label;
    assert.deepEqual(L.parseSensorsData(sensors, /^fan\d+_input/, 'rpm', 'generic', devices).map(label),
        ['Motherboard fan1', 'AMD GPU fan1']);
    assert.deepEqual(L.parseSensorsData(sensors, /^power\d+_average/, 'power', 'gpu', devices).map(label),
        ['AMD GPU PPT']);
});

test('one SATA drive is named by its model', () => {
    const rows = menu({
        sensors: {'drivetemp-scsi-0-0': {Adapter: 'SCSI adapter', temp1: t(33)}},
        facts: {'drivetemp-scsi-0-0': {subsystem: 'scsi', model: 'Samsung SSD 870 EVO 1TB'}},
    });
    assert.deepEqual(rows, ['Samsung SSD 870 EVO 1TB']);
});

// NVIDIA's own driver exposes no hwmon sensors; readings come from the
// NVIDIA provider (nvidia-smi), keyed by the GPU's PCI address.
const nvidia = (pci, name, temp) => ({key: 'nvidia/' + pci, label: name, temp,
    device: {id: 'nvidia:' + pci, kind: 'gpu', name, provider: 'nvidia'}});

test('hybrid laptop: Intel integrated GPU and NVIDIA proprietary driver', () => {
    const rows = menu({
        sensors: {
            'coretemp-isa-0000': {Adapter: 'ISA adapter', 'Package id 0': t(60)},
            'xe-pci-0010': {Adapter: 'PCI adapter', pkg: t(52)},
        },
        facts: {
            'coretemp-isa-0000': {subsystem: 'platform'},
            'xe-pci-0010': {pciClass: '0x030000', vendor: '0x8086'},
        },
        gpus: [nvidia('0000:01:00.0', 'NVIDIA GeForce RTX 4060 Laptop GPU', 50)],
    });
    assert.deepEqual(rows, ['CPU', 'Intel GPU', 'NVIDIA GeForce RTX 4060 Laptop GPU']);
});

test('nouveau is named by PCI vendor', () => {
    const rows = menu({
        sensors: {'nouveau-pci-0100': {Adapter: 'PCI adapter', temp1: t(45)}},
        facts: {'nouveau-pci-0100': {pciClass: '0x030000', vendor: '0x10de'}},
    });
    assert.deepEqual(rows, ['NVIDIA GPU']);
});

test('identical NVIDIA GPUs stay distinct by PCI address', () => {
    const gpus = [
        nvidia('0000:41:00.0', 'NVIDIA GeForce RTX 4090', 61),
        nvidia('0000:01:00.0', 'NVIDIA GeForce RTX 4090', 55),
    ];
    const rows = L.arrangeTemperatures(gpus);
    assert.deepEqual(rows.map(r => [r.displayName, r.key]), [
        ['NVIDIA GeForce RTX 4090 1', 'nvidia/0000:01:00.0'],
        ['NVIDIA GeForce RTX 4090 2', 'nvidia/0000:41:00.0'],
    ]);
});

test('a drive also reported by smartctl and nvme-cli is merged into one device', () => {
    const drives = [
        ...L.assignDevices([{label: 'Samsung SSD 990 PRO 2TB', temp: 39}], 'smartctl', 'drive'),
        ...L.assignDevices([
            {label: 'Samsung SSD 990 PRO 2TB S1', device: 'Samsung SSD 990 PRO 2TB', sensor: 'S1', temp: 39},
            {label: 'Samsung SSD 990 PRO 2TB S2', device: 'Samsung SSD 990 PRO 2TB', sensor: 'S2', temp: 44},
        ], 'nvme-cli', 'drive'),
    ];
    const rows = menu({
        sensors: {'nvme-pci-0100': {Adapter: 'PCI adapter', Composite: t(39), 'Sensor 1': {temp2_input: 44}}},
        facts: {'nvme-pci-0100': {pciClass: '0x010802', model: 'Samsung SSD 990 PRO 2TB'}},
        drives,
    });
    assert.deepEqual(rows, [
        '# Samsung SSD 990 PRO 2TB', 'Composite', 'Sensor 1', 'smartctl', 'nvme-cli S1', 'nvme-cli S2',
    ]);
});

test('drives reported only by other providers are named by model', () => {
    const drives = [
        ...L.assignDevices([{label: 'ST4000DM004-2CV104', temp: 31}], 'udisks2', 'drive'),
        ...L.assignDevices([
            {label: 'KINGSTON SNV2S1000G S1', device: 'KINGSTON SNV2S1000G', sensor: 'S1', temp: 40},
            {label: 'KINGSTON SNV2S1000G S2', device: 'KINGSTON SNV2S1000G', sensor: 'S2', temp: 45},
        ], 'nvme-cli', 'drive'),
    ];
    assert.deepEqual(menu({drives}), ['# KINGSTON SNV2S1000G', 'S1', 'S2', 'ST4000DM004-2CV104']);
});

test('two lm-sensors drives of one model are never guessed for another provider', () => {
    const model = 'CT1000P3SSD8';
    const rows = menu({
        sensors: {
            'nvme-pci-0100': {Adapter: 'PCI adapter', Composite: t(35)},
            'nvme-pci-0200': {Adapter: 'PCI adapter', Composite: t(37)},
        },
        facts: {
            'nvme-pci-0100': {pciClass: '0x010802', model},
            'nvme-pci-0200': {pciClass: '0x010802', model},
        },
        drives: L.assignDevices([{label: model, temp: 36}], 'smartctl', 'drive'),
    });
    assert.deepEqual([...rows].sort(), [model + ' (smartctl)', model + ' 1', model + ' 2'].sort());
});

test('unknown chips fall back to their driver name', () => {
    const rows = menu({
        sensors: {
            'foo_sensor-isa-0000': {Adapter: 'ISA adapter', temp1: t(40)},
            'bar_hub-hid-3-1': {Adapter: 'HID adapter', temp1: t(30), temp2: {temp2_input: 31}},
        },
    });
    assert.deepEqual(rows, ['# bar_hub', 'temp1', 'temp2', 'foo_sensor']);
});

test('names and keys do not depend on the order chips are reported in', () => {
    const sensors = {
        'spd5118-i2c-1-51': {Adapter: 'SMBus', temp1: t(41)},
        'spd5118-i2c-1-50': {Adapter: 'SMBus', temp1: t(40)},
    };
    const reversed = Object.fromEntries(Object.entries(sensors).reverse());
    for (const data of [sensors, reversed]) {
        const devices = L.describeChips(Object.keys(data), () => ({}));
        const readings = L.parseSensorsData(data, TEMP, 'temp', 'generic', devices);
        const named = Object.fromEntries(L.arrangeTemperatures(readings).map(r => [r.key, [r.displayName, r.temp]]));
        assert.deepEqual(named, {
            'spd5118-i2c-1-50/temp1': ['Memory 1', 40],
            'spd5118-i2c-1-51/temp1': ['Memory 2', 41],
        });
    }
});

test('each device kind shows its own temperature icon, others the plain thermometer', () => {
    const device = kind => ({id: kind, kind, name: kind, provider: 'test'});
    const rows = L.arrangeTemperatures(['cpu', 'gpu', 'memory', 'drive', 'wifi', 'network',
        'motherboard', 'system', 'cooling', 'battery', 'other']
        .map(kind => ({key: kind, label: kind, temp: 40, device: device(kind)})));
    assert.deepEqual(Object.fromEntries(rows.map(r => [r.key, r.icon])), {
        cpu: 'temperature-cpu', gpu: 'temperature-gpu', memory: 'temperature-memory',
        drive: 'temperature-drive', wifi: 'temperature-wifi', network: 'temperature-network',
        motherboard: 'temperature-motherboard', system: 'temperature-system',
        cooling: 'temperature-cooling', battery: 'temperature', other: 'temperature',
    });
});

test('every temperature icon is a bundled symbolic SVG GNOME Shell can recolour', () => {
    const icons = new URL('../../extension/icons/', import.meta.url);
    const read = name => readFileSync(new URL(`freon-temperature-${name}-symbolic.svg`, icons), 'utf8');
    for (const name of [...L.KINDS_WITH_ICON, 'plain']) {
        const svg = read(name);
        assert.match(svg, /viewBox="0 0 16 16"/, name);
        // Recolouring overrides fill colours: shapes must be filled paths,
        // without strokes, masks (colour-dependent) or embedded images.
        assert.doesNotMatch(svg, /stroke|<mask|<image|<text/, name);
        assert.ok(svg.includes('<path fill='), name);
    }
    // Device icons: glyph clipped around the thermometer badge, plus the badge.
    for (const name of L.KINDS_WITH_ICON) {
        const svg = read(name);
        assert.match(svg, /<clipPath id="badge-gap">/, name);
        assert.equal((svg.match(/<path fill=[^>]*clip-path="url\(#badge-gap\)"/g) || []).length, 1, name);
        assert.equal((svg.match(/<path fill=/g) || []).length, 2, name);
    }
});

test('readings under a device heading are indented, single-device rows are not', () => {
    const dev = (id, name) => ({id, kind: 'drive', name, provider: 'lm-sensors'});
    const rows = L.arrangeTemperatures([
        {key: 'a/Composite', label: 'Composite', temp: 35, device: dev('lm:a', 'Drive A')},
        {key: 'a/Sensor 1', label: 'Sensor 1', temp: 38, device: dev('lm:a', 'Drive A')},
        {key: 'b/Composite', label: 'Composite', temp: 33, device: dev('lm:b', 'Drive B')},
    ]);
    assert.deepEqual(rows.map(r => [r.type === 'device-heading' ? '# ' + r.label : r.displayName, !!r.grouped]), [
        ['# Drive A', false], ['Composite', true], ['Sensor 1', true], ['Drive B', false],
    ]);
});
