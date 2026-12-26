// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import {parseIpmiSensors} from './outputParsers.js';
import Provider from './provider.js';
import {assignDevices} from './sensorLogic.js';

export default class FreeipmiUtil extends Provider {
    constructor(onUpdate) {
        super('FreeIPMI', onUpdate);
        // The first run collects the descriptions of all sensors in a cache
        // file. When it is killed, the file stays incomplete, and every later
        // run fails until the user removes it.
        this._commandSeconds = 120;
        this._readingSeconds = 130;
        this._canKillSlow = false;
        this._canKillAtStop = false;
    }

    async read(cancellable) {
        const program = await this.program('ipmi-sensors', cancellable);
        // --comma-separated-output: pseudo csv output format, splitting on comma is good enough for the values we read.
        const {output, status} = await this.run([program, '--comma-separated-output']);
        if (status !== 0 && output.trim() === '')
            throw new Error(`ipmi-sensors: no output, exit status ${status}`);
        const readings = parseIpmiSensors(output);
        return {...readings, temp: assignDevices(readings.temp, 'freeipmi', 'other')};
    }
}
