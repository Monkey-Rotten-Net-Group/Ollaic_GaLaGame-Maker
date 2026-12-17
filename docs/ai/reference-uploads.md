# AI reference uploads

Authors can attach local text files to a single AI message using **+ → 上传新文件**.
The button is available when a project is open. Each successful import attaches the file
immediately. If some selections fail, the others remain attached. The panel reopens with a
dismissible error and a toast shows the same failure details.

The tray shows the pending attachments. Removing a chip detaches that file. Sending clears
the tray and displays the attachments on the sent message. To reuse a stored file, select it
again in the panel. Click a filename to preview up to 80 lines. The trash button deletes the
stored copy and detaches it from the pending message. Each import has a unique ID, so files
with identical names can coexist.

## Import limits and encoding

| Limit | Enforcement |
| --- | --- |
| 20 MB per file | Both the source and normalized UTF-8 copy must fit within 20 MiB. Split larger files before uploading. |
| 100 MB per project | The sum of stored reference bodies after normalization must fit within 100 MiB. A rejected import reports current usage and the limit. |
| 50 files per project | Delete unused references to free space or file slots. Detaching a file keeps it in storage. |

The UI uses MB for 1,048,576 bytes. The backend checks actual stored sizes, including for
older entries that recorded source sizes. Index metadata does not count toward the quota.

Supported extensions are `txt`, `md`, `markdown`, `json`, `csv`, `tsv`, `yaml`, `yml`,
`xml`, `html`, `htm`, `log`, `srt`, `ini` and `toml`. Import media through the asset library.

Import first tries strict UTF-8 and strips its BOM. A UTF-16 LE or BE BOM selects the
corresponding decoder. Other non-UTF-8 input is tried as GB18030, which also supports GBK
and GB2312. Malformed sequences, NUL characters, binary control characters and empty files
are rejected. If decoding fails, save the source as UTF-8 and retry. Import writes UTF-8
with CRLF and lone CR converted to LF. The original file stays unchanged.

## Project storage and snapshots

`.webgal-editor/ai-uploads/index.json` records the metadata. Each body lives beside the
index under its ID and a sanitized filename. The listing omits missing files. The store is
outside `game/`, so the runtime and exported builds exclude it.

Snapshots exclude the entire `ai-uploads/` directory to avoid duplicating large files.
Restore preserves the live index and bodies, including files added after the snapshot.
It ignores copies embedded in older snapshots. Restoring a snapshot cannot recover a
deleted reference. Back up the directory separately if those copies are needed.

## Agent access

Only attachments on the current message are available to the agent. The prompt lists up
to 20 attached files with names, IDs, sizes, line counts and summaries of up to 200
characters. The agent should ignore unrelated attachments. All three tools are read-only.
Changes to playable content still require a staged preview and approval.

1. `list_reference_files` lists attached IDs, names, line and character counts, and summaries.
   With no attachments it returns an empty list without querying storage.
2. For a large file, call `search_reference_file` with `id` and `query` first. Search uses a
   case-insensitive literal substring on each line. A query must be a nonblank single line
   of up to 800 characters. `maxMatches` defaults to 20 and is clamped to 1–50.
   `contextLines` defaults to 1 and is clamped to 0–3 on each side.
3. Pass a hit’s `line` and `fromChar` to `read_reference_file` as `fromLine` and `fromChar`.
   Both tools resolve IDs and full filenames against the attached subset. Prefer the ID
   when multiple attachments share a name.

Search returns one hit per matching line in file order. Each entry contains a one-based
`line`, zero-based excerpt offset `fromChar`, original `text` around the first hit (up to
800 characters), and `before` and `after` arrays (up to 200 characters per context line).
The total text budget is 12,000 characters. `truncated` indicates omitted hits or clipped
excerpts. Narrow the query or reduce context for more targeted results.

Reads start at line 1 and character 0 by default. `maxLines` defaults to 200 and is clamped
to 1–800. Each page contains at most 12,000 characters, including line separators. Use
`nextLine` and `nextChar` together to resume even within a long line. A partial page can
have `truncated: true` because it started partway through the file. A null cursor means
there is no more text. Reads past EOF return an empty page.

Both commands stream the checked UTF-8 file line by line and scan to EOF for an accurate
`totalLines`. Memory use depends on the longest line and bounded result size. Providers
without tool support receive inline excerpts of attached files, sharing an 8,000-character
target with a minimum budget of 500 characters per attachment.

## Implementation

- [Upload storage and commands](../../apps/desktop/src-tauri/src/ai/uploads.rs)
- [Snapshot creation and restore](../../apps/desktop/src-tauri/src/webgal/project.rs)
- [IPC and prompt context](../../apps/desktop/src/app/lib/ai-uploads-ipc.ts)
- [Read-only tools](../../apps/desktop/src/app/lib/ai-tools.ts)
- [Upload state](../../apps/desktop/src/app/hooks/useAiAgent.ts) and [attachment controls](../../apps/desktop/src/app/components/AiUploadsPanel.tsx)
