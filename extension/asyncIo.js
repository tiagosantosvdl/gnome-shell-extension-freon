// Files, directories and programs, looked up without blocking the Shell.
// A missing or unreadable file is an empty answer; only cancelling throws.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Promise of one asynchronous Gio call. Gio._promisify() would change the
// methods for the Shell and every other extension.
export function gioCall(start, finish) {
    return new Promise((resolve, reject) => {
        start((_source, result) => {
            try {
                resolve(finish(result));
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function orElse(fallback, promise) {
    try {
        return await promise;
    } catch (e) {
        if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            throw e;
        return fallback;
    }
}

export function readText(path, cancellable) {
    const file = Gio.File.new_for_path(path);
    return orElse('', gioCall(
        done => file.load_contents_async(cancellable, done),
        result => new TextDecoder().decode(file.load_contents_finish(result)[1]).trim()));
}

function queryInfo(path, attributes, flags, cancellable) {
    const file = Gio.File.new_for_path(path);
    return orElse(null, gioCall(
        done => file.query_info_async(attributes, flags, GLib.PRIORITY_DEFAULT, cancellable, done),
        result => file.query_info_finish(result)));
}

async function enumerate(path, cancellable) {
    const file = Gio.File.new_for_path(path);
    const children = await gioCall(
        done => file.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT, cancellable, done),
        result => file.enumerate_children_finish(result));
    const names = [];
    try {
        for (;;) {
            const infos = await gioCall(
                done => children.next_files_async(100, GLib.PRIORITY_DEFAULT, cancellable, done),
                result => children.next_files_finish(result));
            if (infos.length === 0)
                return names.sort();
            names.push(...infos.map(info => info.get_name()));
        }
    } finally {
        // Not left to the garbage collector: this runs at every update.
        await gioCall(
            done => children.close_async(GLib.PRIORITY_DEFAULT, null, done),
            result => children.close_finish(result));
    }
}

export function listNames(path, cancellable) {
    return orElse([], enumerate(path, cancellable));
}

export async function linkTarget(path, cancellable) {
    const info = await queryInfo(path, 'standard::symlink-target',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, cancellable);
    return info?.get_symlink_target() ?? '';
}

// Path of an installed program, or null. GLib.find_program_in_path() waits for
// every directory of PATH, which can be in a network home.
export async function findProgram(name, cancellable) {
    for (const dir of (GLib.getenv('PATH') ?? '/usr/bin:/bin').split(':')) {
        if (!dir.startsWith('/'))
            continue;
        const path = GLib.build_filenamev([dir, name]);
        const info = await queryInfo(path, 'standard::type,access::can-execute',
            Gio.FileQueryInfoFlags.NONE, cancellable);
        if (info?.get_file_type() === Gio.FileType.REGULAR && info.get_attribute_boolean('access::can-execute'))
            return path;
    }
    return null;
}
