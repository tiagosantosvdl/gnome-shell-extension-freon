// Runs one program and collects what it prints, within a time and size limit.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {gioCall} from './asyncIo.js';

const FLAGS = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;
const CHUNK_BYTES = 64 * 1024;
const MAX_OUTPUT_BYTES = 1024 * 1024;

// Programs that have not ended yet, by command line: {process, ended}, with the
// promise of its end. A killed program lives on while the kernel waits for its
// device. A program is not started a second time next to it, not even after a
// screen lock.
const running = new Map();

export default class Command {
    // `canKill`: whether to end the program when it is too slow or prints too much.
    constructor(argv, seconds, canKill) {
        this._argv = argv;
        this._key = argv.join('\0');
        this._seconds = seconds;
        this._canKill = canKill;
        this._cancellable = new Gio.Cancellable();
        this._limitId = 0;
        this._fail = null;
    }

    // Resolves to {output, status}, status -1 for a program ended by a signal.
    // Rejects when the program cannot start, prints too much, is too slow or
    // is stopped. An exit status other than 0 is left to the caller.
    async run() {
        const stopped = new Promise((_resolve, reject) => {
            this._fail = reject;
        });
        this._limitId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._seconds, () => {
            this._limitId = 0;
            this.stop(`no answer within ${this._seconds} seconds`, this._canKill);
            return GLib.SOURCE_REMOVE;
        });
        try {
            return await Promise.race([this._execute(), stopped]);
        } finally {
            this._end();
        }
    }

    // Gives up on the program, and ends it if asked to: also one that is left
    // from an earlier run.
    stop(reason, kill) {
        if (kill)
            running.get(this._key)?.process.force_exit();
        this._end();
        this._fail(new Error(reason));
    }

    _end() {
        if (this._limitId)
            GLib.Source.remove(this._limitId);
        this._limitId = 0;
        this._cancellable.cancel();
    }

    async _execute() {
        await running.get(this._key)?.ended;
        if (this._cancellable.is_cancelled())
            return null;

        const process = Gio.Subprocess.new(this._argv, FLAGS);
        const ended = new Promise(resolve => {
            process.wait_async(null, () => {
                running.delete(this._key);
                resolve();
            });
        });
        running.set(this._key, {process, ended});

        let output = '';
        try {
            output = await this._readAll(process.get_stdout_pipe());
        } catch (e) {
            if (this._canKill && !this._cancellable.is_cancelled())
                process.force_exit();
            throw e;
        }
        await ended;
        return {output, status: process.get_if_exited() ? process.get_exit_status() : -1};
    }

    async _readAll(stream) {
        const chunks = [];
        let size = 0;
        try {
            for (;;) {
                const bytes = await gioCall(
                    done => stream.read_bytes_async(CHUNK_BYTES, GLib.PRIORITY_DEFAULT, this._cancellable, done),
                    result => stream.read_bytes_finish(result));
                if (bytes.get_size() === 0)
                    break;
                size += bytes.get_size();
                if (size > MAX_OUTPUT_BYTES)
                    throw new Error(`more than ${MAX_OUTPUT_BYTES} bytes of output`);
                chunks.push(bytes.toArray());
            }
        } finally {
            stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
        }

        const all = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
            all.set(chunk, offset);
            offset += chunk.length;
        }
        return new TextDecoder().decode(all);
    }
}
