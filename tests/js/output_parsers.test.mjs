// What the sensor programs print, good and bad.
import {test} from 'node:test';

import {cleanReadings, parseIpmiSensors, parseLiquidctl, parseNvidiaPower, parseNvidiaProcesses, parseNvidiaTemperature,
    parseNvmeList, parseNvmeSmartLog, parseSensors, parseSmartctl, parseSmartctlScan} from '../../extension/outputParsers.js';
import assert from './assert.mjs';

test('sensors: values that cannot be read leave the others', () => {
    // As printed by lm-sensors 3.6 when reading a value fails: the separators
    // stay, and a value that cannot be read by design prints its label.
    const output = `{
   "chip-isa-0000":{
      "first":{
,
         "temp1_max": 90.000,
         "temp1_crit": 95.000
      },
      "middle":{
         "temp2_input": 41.000,
,
         "temp2_crit": 95.000
      },
      "last":{
         "temp3_input": 42.000,

      },
      "label":{
(label),
         "temp4_input": 43.000
      },
      "numbers":{
         "temp5_input": nan,
         "temp5_max": -nan,
         "temp5_crit": inf,
         "temp5_min": -5.000
      },
      "Nancy":{
         "temp6_input": 44.000
      }
   }
}
`;
    const chip = parseSensors(output)['chip-isa-0000'];
    assert.deepEqual(Object.keys(chip), ['first', 'middle', 'last', 'label', 'numbers', 'Nancy']);
    assert.deepEqual(['middle', 'last', 'label', 'Nancy'].map((name, i) => chip[name][`temp${[2, 3, 4, 6][i]}_input`]),
        [41, 42, 43, 44]);
    assert.deepEqual(chip.numbers, {temp5_input: null, temp5_max: null, temp5_crit: null, temp5_min: -5});
});

test('sensors: errors among the values, more than one', () => {
    const chip = parseSensors(`{"chip":{"a":{
ERROR: Can't get value of subfeature temp1_input: Can't read
         "temp1_max": 90.0},"b":{
ERROR: Can't get value of subfeature temp2_max: Can't read
         "temp2_input": 40.0},"c":{
ERROR: Can't get value of subfeature temp3_max: I/O error
         "temp3_input": 41.0}}}`).chip;
    assert.deepEqual(chip, {a: {temp1_max: 90}, b: {temp2_input: 40}, c: {temp3_input: 41}});
});

test('sensors: long odd output is refused quickly', () => {
    for (const odd of [' ', '(', ',', '\t,', ')', 'ERROR: ', '"a": ', '-', '{']) {
        const start = performance.now();
        assert.throws(() => parseSensors(`${odd.repeat(1000000 / odd.length)}x`), /expected JSON/);
        assert.ok(performance.now() - start < 1000, `${JSON.stringify(odd)} took too long`);
    }
});

test('sensors: an endless list of chips is refused', () => {
    const chips = count => JSON.stringify(Object.fromEntries(Array.from({length: count},
        (_, i) => [`x-pci-${i}`, {temp1: {temp1_input: 20}}])));
    assert.equal(Object.keys(parseSensors(chips(500))).length, 500);
    assert.throws(() => parseSensors(chips(501)), /more than 500 chips/);
});

test('sensors: nothing at all, and something else', () => {
    assert.deepEqual(parseSensors(''), {});
    assert.deepEqual(parseSensors('\n'), {});
    assert.throws(() => parseSensors('Segmentation fault'), /expected JSON/);
    assert.throws(() => parseSensors('{"chip":{"a":{"temp1_input": 4'), /expected JSON/);
    assert.throws(() => parseSensors('5'), /expected JSON/);
});

test('only named readings with a number are used, up to a limit', () => {
    const clean = cleanReadings({
        temp: [{label: 'ok', temp: 1}, {label: 'none', temp: null}, {label: 'NaN', temp: NaN}, {label: 'text', temp: '5'},
            {label: '', temp: 5}, {label: 'x'.repeat(5000), temp: 5}, {label: 'failed', failed: true}],
        rpm: Array.from({length: 100000}, (_, i) => ({label: `fan${i}`, rpm: i})),
    });
    assert.deepEqual(clean.temp.map(r => r.label), ['ok', 'none', 'failed']);
    assert.equal(clean.rpm.length, 500);
    assert.deepEqual(clean.battery, []);
});

test('only a temperature can be without a value', () => {
    const clean = cleanReadings({
        gpu: [{label: 'asleep', temp: null}],
        rpm: [{label: 'pump', rpm: null}, {label: 'fan', rpm: 0}],
        volt: [{label: '+12V', volt: null}],
        power: [{label: 'PPT', power: null}],
        battery: [{label: 'BAT0 Power', power: null}],
        disks: [{label: {toString: null}, temp: 30}, {label: 7, temp: 30}],
    });
    assert.deepEqual(clean, {temp: [], gpu: [{label: 'asleep', temp: null}], disks: [], rpm: [{label: 'fan', rpm: 0}],
        volt: [], power: [], battery: []});
});

test('ipmi-sensors: lines that are not readings are skipped', () => {
    const readings = parseIpmiSensors('Caching SDR repository information\nID,Name,Type,Reading,Units,Event\n' +
        '1,CPU Temp,Temperature,40.50,C,\'OK\'\n2,Broken\n\n3,FAN 1,Fan,N/A,RPM,N/A\n4,Weird,Fan,abc,RPM,N/A\n');
    assert.deepEqual(readings.temp, [{label: 'CPU Temp', temp: 40.5}]);
    assert.deepEqual(cleanReadings(readings).rpm, []);
});

test('liquidctl: anything but a list of devices is refused', () => {
    assert.throws(() => parseLiquidctl(''), /expected JSON/);
    assert.deepEqual(parseLiquidctl('{}'), {temp: [], rpm: [], volt: []});
    assert.deepEqual(parseLiquidctl('[{"description":"A B","status":"none"}]'), {temp: [], rpm: [], volt: []});
});

test('NVIDIA: the power state is found by name, not by line', () => {
    const old = 'Runtime D3 status:          Enabled (fine-grained)\nVideo Memory:               Off\n\nGPU Hardware Support:\n' +
        ' Video Memory Self Refresh: Not Supported\n Video Memory Off:          Supported\n';
    assert.deepEqual(parseNvidiaPower(old), {asleep: true, canSleep: true});
    const recent = 'Runtime D3 status:          Disabled by default\nTegra iGPU Rail-Gating:     Disabled\n' +
        'Video Memory:               Active\n\nGPU Hardware Support:\n Video Memory Off:          Supported\n';
    assert.deepEqual(parseNvidiaPower(recent), {asleep: false, canSleep: false});
    assert.deepEqual(parseNvidiaPower(recent.replace('Active', 'Off')), {asleep: true, canSleep: false});
    assert.deepEqual(parseNvidiaPower(''), {asleep: false, canSleep: false});
});

test('NVIDIA: name and temperature, between warnings', () => {
    assert.deepEqual(parseNvidiaTemperature('NVIDIA GeForce RTX 4070, 45\n'), {name: 'NVIDIA GeForce RTX 4070', temp: 45});
    assert.deepEqual(parseNvidiaTemperature('Tesla, rev 2, 45\nWARNING: infoROM is corrupted at gpu 0000:01:00.0\n'),
        {name: 'Tesla, rev 2', temp: 45});
    assert.deepEqual(parseNvidiaTemperature('GRID, [N/A]'), {name: 'GRID', temp: null});
    for (const output of ['', 'No devices were found', 'NVIDIA-SMI has failed because it couldn\'t communicate', ', 45'])
        assert.throws(() => parseNvidiaTemperature(output), /nvidia-smi/);
});

test('NVIDIA: a card used by nothing but the display server can sleep', () => {
    const header = '# gpu         pid   type     sm    mem    enc    dec    command \n# Idx           #    C/G      %      %      %      %    name \n';
    const row = name => `    0       2345     G      1      0      -      -    ${name}          \n`;
    assert.equal(parseNvidiaProcesses(header + row('-')), true);
    assert.equal(parseNvidiaProcesses(header + row('Xorg')), true);
    assert.equal(parseNvidiaProcesses(header + row('gnome-shell')), true);
    assert.equal(parseNvidiaProcesses(header + row('blender')), false);
    assert.equal(parseNvidiaProcesses(header + row('gnome-shell') + row('blender')), false);
    assert.equal(parseNvidiaProcesses(header), true);
    assert.equal(parseNvidiaProcesses('Not supported on the device(s)\n'), true);
});

test('smartctl: odd device names and too many of them are left out', () => {
    const scan = names => parseSmartctlScan(JSON.stringify({devices: names.map(name => ({name}))}));
    assert.deepEqual(scan(['--test=long', null, '/dev/sda', '/dev/sda', `/dev/${'x'.repeat(5000)}`]), ['/dev/sda']);
    assert.equal(scan(Array.from({length: 5000}, (_, i) => `/dev/sd${i}`)).length, 100);
});

test('smartctl: devices and temperatures', () => {
    assert.deepEqual(parseSmartctlScan('{"devices":[{"name":"/dev/sda"},{"name":"/dev/sda"},{"name":"-x"},{"name":5},null]}'),
        ['/dev/sda']);
    assert.deepEqual(parseSmartctlScan('{}'), []);
    assert.deepEqual(parseSmartctl('{"model_name":"M","temperature":{"current":30}}', '/dev/sda'), [{label: 'M', temp: 30}]);
    assert.deepEqual(parseSmartctl('{"scsi_model_name":"S","temperature":{"current":30}}', '/dev/sda'),
        [{label: 'S', temp: 30}]);
    assert.deepEqual(parseSmartctl('{"temperature":{"current":30}}', '/dev/sda'), [{label: '/dev/sda', temp: 30}]);
    assert.throws(() => parseSmartctl('{"model_name":"M"}', '/dev/sda'), /no temperature for \/dev\/sda/);
});

test('nvme: devices and temperatures', () => {
    const models = parseNvmeList('{"Devices":[{"DevicePath":"/dev/nvme0n1","ModelNumber":"M "},{"DevicePath":"/dev/nvme1n1"}]}');
    assert.deepEqual([...models], [['/dev/nvme0n1', 'M'], ['/dev/nvme1n1', '/dev/nvme1n1']]);
    assert.equal(parseNvmeList('{}').size, 0);
    const celsius = readings => readings.map(({label, temp}) => [label, Math.round(temp)]);
    assert.deepEqual(celsius(parseNvmeSmartLog('{"temperature":310}', 'M', '/dev/nvme0n1')), [['M', 37]]);
    assert.deepEqual(celsius(parseNvmeSmartLog('{"temperature":310,"temperature_sensor_1":311,"temperature_sensor_2":320}',
        'M', '/dev/nvme0n1')), [['M S1', 38], ['M S2', 47]]);
    assert.throws(() => parseNvmeSmartLog('{"error":"denied"}', 'M', '/dev/nvme0n1'), /no temperature/);
});
