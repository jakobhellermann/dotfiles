# Load shared objects of a core from its NT_FILE mappings, for cores whose
# link map gdb cannot find (static-pie loaders like wine-preloader).
import re
import struct

import gdb

NT_FILE = 0x46494C45
PT_NOTE = 4


def is_elf(path):
    try:
        with open(path, "rb") as f:
            return f.read(4) == b"\x7fELF"
    except OSError:
        return False


def has_interp(path):
    """Whether a 64-bit little-endian ELF has a PT_INTERP program header."""
    with open(path, "rb") as f:
        header = f.read(64)
    if len(header) < 64 or header[:4] != b"\x7fELF":
        return False
    (phoff,) = struct.unpack_from("<Q", header, 0x20)
    phentsize, phnum = struct.unpack_from("<HH", header, 0x36)
    with open(path, "rb") as f:
        f.seek(phoff)
        table = f.read(phentsize * phnum)
    return any(
        struct.unpack_from("<I", table, i * phentsize)[0] == 3 for i in range(phnum)
    )


def live_mappings():
    """(start, file_offset, path) triples from `info proc mappings`."""
    out = gdb.execute("info proc mappings", to_string=True)
    for line in out.splitlines():
        m = re.match(
            r"\s*(0x[0-9a-f]+)\s+0x[0-9a-f]+\s+0x[0-9a-f]+\s+(0x[0-9a-f]+)\s+(?:\S+\s+)?(/\S.*)$",
            line,
        )
        if m:
            yield int(m.group(1), 16), int(m.group(2), 16), m.group(3).strip()


def core_path():
    """Core dump path of the current progspace, or None."""
    out = gdb.execute("info files", to_string=True)
    m = re.search(r"Local core dump file:\s*\n\s*`([^']+)'", out)
    return m.group(1) if m else None


def ntfile_note_entries(data):
    """(start, file_offset, path) triples from one PT_NOTE blob."""
    entries = []
    off = 0
    while off + 12 <= len(data):
        namesz, descsz, ntype = struct.unpack_from("<III", data, off)
        off += 12
        off += (namesz + 3) & ~3
        if ntype != NT_FILE or off + descsz > len(data):
            off += (descsz + 3) & ~3
            continue
        desc = data[off : off + descsz]
        off += (descsz + 3) & ~3
        if len(desc) < 16:
            continue
        (count,) = struct.unpack_from("<Q", desc, 0)
        if 16 + count * 24 > len(desc):
            continue
        names, npos, blob = [], 0, desc[16 + count * 24 :]
        for _ in range(count):
            end = blob.find(b"\x00", npos)
            if end < 0:
                break
            names.append(blob[npos:end].decode("utf-8", "replace"))
            npos = end + 1
        for i in range(min(count, len(names))):
            start, _end, file_ofs = struct.unpack_from("<QQQ", desc, 16 + i * 24)
            entries.append((start, file_ofs, names[i]))
    return entries


def core_mappings(path):
    """(start, file_offset, path) triples from a core's NT_FILE note."""
    with open(path, "rb") as f:
        header = f.read(64)
        if header[:4] != b"\x7fELF" or header[4] != 2 or header[5] != 1:
            return []
        (phoff,) = struct.unpack_from("<Q", header, 0x20)
        phentsize, phnum = struct.unpack_from("<HH", header, 0x36)
        f.seek(phoff)
        phdrs = f.read(phentsize * phnum)
        entries = []
        for i in range(phnum):
            p_type, _flags, p_offset, _vaddr, _paddr, p_filesz, _memsz, _align = (
                struct.unpack_from("<IIQQQQQQ", phdrs, i * phentsize)
            )
            if p_type != PT_NOTE:
                continue
            f.seek(p_offset)
            data = f.read(p_filesz)
            entries += ntfile_note_entries(data)
        return entries


def load_solibs():
    inf = gdb.selected_inferior()
    if inf.connection.type != "core":
        mappings = live_mappings()
    else:
        # gdb >= 18 exposes the core's mapped files directly
        core_obj = getattr(inf, "corefile", None)
        if core_obj is not None:
            mappings = [
                (region.start, region.file_offset, mapped.filename)
                for mapped in core_obj.mapped_files()
                for region in mapped.regions
            ]
        else:
            core = core_path()
            if not core:
                return 0
            mappings = core_mappings(core)
    seen = set()
    for start, offset, path in mappings:
        if offset != 0 or path in seen or not is_elf(path):
            continue
        seen.add(path)
        gdb.execute(f'add-symbol-file "{path}" -o {start:#x}', to_string=True)
    gdb.write(f"ntfile-solibs: loaded {len(seen)} objects\n")


class NtFileSolibs(gdb.Command):
    """Add symbol files for every ELF mapped at file offset 0."""

    def __init__(self):
        super().__init__("ntfile-solibs", gdb.COMMAND_FILES)

    def invoke(self, arg, from_tty):
        load_solibs()


def on_corefile_changed(event):
    # gdb >= 18
    if event.inferior.corefile is None:
        return
    exe = gdb.current_progspace().filename
    if not exe or has_interp(exe):
        return
    gdb.execute("ntfile-solibs")


# Without PT_INTERP gdb has no link map to find the core's shared objects through.
_loading = False


def on_new_objfile(event):
    global _loading
    # add-symbol-file below fires new_objfile again
    if _loading:
        return
    try:
        inf = gdb.selected_inferior()
    except gdb.error:
        # objfile events also fire before any inferior exists ("file", "exec-file")
        return
    conn = inf.connection
    if conn is None or conn.type != "core":
        return
    exe = gdb.current_progspace().filename
    if not exe or has_interp(exe):
        return
    _loading = True
    try:
        gdb.execute("ntfile-solibs")
    finally:
        _loading = False


NtFileSolibs()
if hasattr(gdb.events, "corefile_changed"):
    gdb.events.corefile_changed.connect(on_corefile_changed)
else:
    # gdb < 18 has no corefile_changed; approximate it from objfile loads
    gdb.events.new_objfile.connect(on_new_objfile)
