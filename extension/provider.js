// Base of the sensor providers: one reading at a time, within a time limit,
// and without old values standing in for a reading that failed.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {findProgram} from './asyncIo.js';
import Command from './command.js';
import {cleanReadings} from './outputParsers.js';

const COMMAND_SECONDS = 15;
const READING_SECONDS = 45;
const RETRY_MISSING_SECONDS = 60;
const REPEAT_LOG_SECONDS = 600;
const NEW_LOG_SECONDS = 60;

const now = () => GLib.get_monotonic_time() / GLib.USEC_PER_SEC;

class MissingProgram extends Error {}

export default class Provider {
    // `onUpdate` is called after every reading, also after one that failed.
    constructor(name, onUpdate) {
        this.name = name;
        // Readings by kind (see cleanReadings), or null when the last attempt failed.
        this.data = null;
        // Whether the first attempt has ended, well or not.
        this.answered = false;
        // Whether the program that gives the readings is not installed.
        this.missing = false;

        this._onUpdate = onUpdate;
        this._readingSeconds = READING_SECONDS;
        this._commandSeconds = COMMAND_SECONDS;
        // Whether a program that is too slow can be killed, and one that is
        // still running when the provider stops.
        this._canKillSlow = true;
        this._canKillAtStop = true;
        this._limitId = 0;
        this._reading = false;
        this._cancellable = null;
        this._commands = new Set();
        this._program = null;
        this._missingSince = 0;
        // Last good readings by device, see readEach().
        this._last = new Map();
        // Failures of the current reading.
        this._problems = [];
        // Failures in the journal: Map from message to time.
        this._logged = new Map();
        this._loggedTime = -Infinity;
    }

    // Overridden: resolves to the readings, for example {temp: [...], rpm: [...]}.
    async read(_cancellable) {
        return {};
    }

    // Starts a reading, unless one is still running.
    refresh() {
        if (this._reading || !this._onUpdate)
            return;
        if (this.missing && now() - this._missingSince < RETRY_MISSING_SECONDS)
            return;
        this._reading = true;
        this._refresh()
            .catch(e => console.error(e, `Freon: ${this.name}`))
            .finally(() => {
                this._reading = false;
            });
    }

    destroy() {
        this._onUpdate = null;
        this._stop(this._canKillAtStop);
    }

    async _refresh() {
        this._cancellable = new Gio.Cancellable();
        this._problems = [];
        this._limitId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._readingSeconds, () => {
            this._limitId = 0;
            this._stop(this._canKillSlow);
            this._problems.push(new Error(`no reading within ${this._readingSeconds} seconds`));
            this._finish(null);
            return GLib.SOURCE_REMOVE;
        });

        let data = null;
        try {
            data = cleanReadings(await this.read(this._cancellable));
        } catch (e) {
            this._problems.push(e);
        }

        // Zero: the time limit has passed or the provider was destroyed.
        if (!this._limitId)
            return;
        GLib.Source.remove(this._limitId);
        this._limitId = 0;
        this._finish(data);
    }

    _stop(kill) {
        if (this._limitId)
            GLib.Source.remove(this._limitId);
        this._limitId = 0;
        this._cancellable?.cancel();
        for (const command of this._commands)
            command.stop('stopped', kill);
    }

    _finish(data) {
        this.data = data;
        this.answered = true;
        this.missing = this._problems.some(problem => problem instanceof MissingProgram);
        if (this.missing)
            this._missingSince = now();
        this._log();
        this._onUpdate();
    }

    // Each failure is logged once; again only when ten minutes later there was a
    // reading without it. Not more than one message a minute: with several
    // failures at once the others follow later.
    _log() {
        const messages = new Set(this._problems.map(problem => problem.message ?? String(problem)));
        const time = now();
        for (const [message, loggedAt] of this._logged) {
            if (!messages.has(message) && time - loggedAt >= REPEAT_LOG_SECONDS)
                this._logged.delete(message);
        }

        const message = [...messages].find(m => !this._logged.has(m));
        if (message === undefined || time - this._loggedTime < NEW_LOG_SECONDS)
            return;
        this._logged.set(message, time);
        this._loggedTime = time;
        console.warn(`Freon: ${this.name}: ${message}`);
    }

    // Path of the program that gives the readings.
    async program(name, cancellable) {
        this._program ??= await findProgram(name, cancellable);
        if (!this._program)
            throw new MissingProgram(`${name} is not installed`);
        return this._program;
    }

    // Resolves to {output, status}, see Command.
    async run(argv) {
        const name = GLib.path_get_basename(argv[0]);
        if (this._cancellable.is_cancelled())
            throw new Error(`${name}: stopped`);
        const command = new Command(argv, this._commandSeconds, this._canKillSlow);
        this._commands.add(command);
        try {
            return await command.run();
        } catch (e) {
            // It cannot be started: look it up again next time.
            if (e instanceof GLib.Error)
                this._program = null;
            throw new Error(`${name}: ${e.message}`);
        } finally {
            this._commands.delete(command);
        }
    }

    lastReadings(device) {
        return this._last.get(device) ?? [];
    }

    // Readings of several devices, each read on its own. One that fails keeps
    // its last readings, marked as failed, so that the names of the others
    // stay the same. Throws when nothing at all is known.
    async readEach(devices, read) {
        const results = await Promise.all(devices.map(async device => {
            try {
                const readings = await read(device);
                this._last.set(device, readings);
                return {readings};
            } catch (error) {
                return {error, readings: this.lastReadings(device).map(r => ({...r, failed: true}))};
            }
        }));
        this._problems.push(...results.filter(result => result.error).map(result => result.error));
        for (const device of this._last.keys()) {
            if (!devices.includes(device))
                this._last.delete(device);
        }

        const readings = results.flatMap(result => result.readings);
        if (readings.length === 0 && this._problems.length > 0)
            throw this._problems[0];
        return readings;
    }
}
