// Unit tests for the GNOME-free helpers: `python3 tests/js_test.py`.
import {test} from 'node:test';

import {temperatureStats, batteryPower, migrateHotSensors} from '../../extension/sensorLogic.js';
import assert from './assert.mjs';

test('average covers every valid temperature, not just the last one', () => {
    // Readings from the reported menu: the old code showed 36 (the last value).
    const temps = [42, 46, 48, 48, 42, 46, 46, 36, 32, 40, 32, 36];
    const {mean, max} = temperatureStats(temps);
    assert.equal(mean, temps.reduce((a, b) => a + b) / temps.length);
    assert.equal(max, 48);
});

test('missing or invalid temperatures are ignored', () => {
    assert.deepEqual(temperatureStats([null, NaN, -1, undefined, 50, 30]), {mean: 40, max: 50});
});

test('without a valid temperature there is no average', () => {
    assert.deepEqual(temperatureStats([]), {mean: null, max: null});
    assert.deepEqual(temperatureStats([null]), {mean: null, max: null});
});

test('battery power uses power_now when present', () => {
    assert.equal(batteryPower({power_now: '7250000', status: 'Charging'}), 7.25);
    assert.equal(batteryPower({power_now: '7250000\n', status: 'Discharging\n'}), -7.25);
});

test('battery power falls back to current_now x voltage_now', () => {
    // 1.5 A at 16.8 V
    const watts = batteryPower({power_now: '', current_now: '1500000', voltage_now: '16800000', status: 'Discharging'});
    assert.ok(Math.abs(watts - -25.2) < 1e-9);
    // Drivers that already report a negative current are not flipped back to positive.
    const signed = batteryPower({current_now: '-1500000', voltage_now: '16800000', status: 'Discharging'});
    assert.ok(Math.abs(signed - -25.2) < 1e-9);
    assert.equal(batteryPower({current_now: '0', voltage_now: '16818000', status: 'Full'}), 0);
});

test('battery power is unavailable rather than NaN', () => {
    assert.equal(batteryPower({power_now: '', current_now: '', voltage_now: '16818000', status: 'Full'}), null);
    assert.equal(batteryPower({}), null);
});

const SENSORS = [
    {key: 'amdgpu-pci-6600/edge', label: 'edge'},
    {key: 'k10temp-pci-00c3/Tctl', label: 'Tctl'},
    {key: 'spd5118-i2c-19-50/temp1', label: 'temp1'},
    {key: 'spd5118-i2c-19-51/temp1', label: 'temp1'},
    {key: 'nvme-pci-0100/Composite', label: 'Composite'},
    {key: 'nvme-pci-0500/Composite', label: 'Composite'},
    {label: 'Samsung SSD 990 PRO'},          // provider without a stable key
    {key: '__average__', label: 'Average'},
];

test('unambiguous legacy selections move to the stable key', () => {
    const {hot, renames} = migrateHotSensors(['Tctl', 'edge'], SENSORS);
    assert.deepEqual(hot, ['k10temp-pci-00c3/Tctl', 'amdgpu-pci-6600/edge']);
    assert.deepEqual(renames, [['Tctl', 'k10temp-pci-00c3/Tctl'], ['edge', 'amdgpu-pci-6600/edge']]);
});

test('ambiguous or order-dependent legacy selections are not guessed', () => {
    const {hot, renames} = migrateHotSensors(['temp1', 'temp1-1', 'Composite'], SENSORS);
    assert.deepEqual(hot, ['temp1', 'temp1-1', 'Composite']);
    assert.deepEqual(renames, []);
});

test('current keys and keyless providers are left alone', () => {
    const current = ['k10temp-pci-00c3/Tctl', 'Samsung SSD 990 PRO', '__average__'];
    assert.deepEqual(migrateHotSensors(current, SENSORS), {hot: current, renames: []});
});

test('selections for sensors not reported yet are kept', () => {
    // e.g. lm-sensors output not read yet after login
    const {hot, renames} = migrateHotSensors(['Tctl'], [{label: 'Samsung SSD 990 PRO'}]);
    assert.deepEqual(hot, ['Tctl']);
    assert.deepEqual(renames, []);
});

test('migration never duplicates a selection and is idempotent', () => {
    const first = migrateHotSensors(['Tctl', 'k10temp-pci-00c3/Tctl'], SENSORS);
    assert.deepEqual(first.hot, ['k10temp-pci-00c3/Tctl']);
    assert.deepEqual(migrateHotSensors(first.hot, SENSORS), {hot: first.hot, renames: []});
});
