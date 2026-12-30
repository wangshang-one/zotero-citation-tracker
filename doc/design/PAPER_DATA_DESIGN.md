# Data of papers (`paper-data`, `ai-access`): design of the first package

Risk **critical** for the store, the check and the release of texts; normal for drawing and layout. The user's decisions stand in the [roadmap](../../ROADMAP.md) (`one-plugin`, `paper-data`, `main-window`). This is what is built first, so that the user can try it with twenty papers before anything is hard to change. It stays in an isolated Zotero until the trial has ended.

## Dissection

**Core.** The user can rely on what the chart says about a point: whether they have checked it or an AI has read it, with its conditions and its place in the paper; and a correction made once holds everywhere. The AI has to save work: nothing waits for the user (their decision of 2026-12-30), who looks at what is doubtful and at what they publish.

- P1. Something the user has checked, corrected or decided is lost, or changes without them.
- P2. A value that an AI has read passes for one that the user has checked, or takes the place of one.
- P3. Values of different operating points become one result, or different quantities become one axis.
- P4. An AI gets the text, or the title, of a paper that the user has not put into a dataset.
- P5. The citations suffer: their data, their start, their synchronization.

**Support.** Fields and units, the checks by the program, the table, the chart, the guide for the AI.

**Edges, with their simple answer.** No PDF, no text in it, another file than the one read: said so, the data stay. No laser result in a paper: the reading says so, and the paper is done. The item is gone or merged: its results stay, with title, author and year as they were, and are shown as without a paper.

## Model

1. **Everything is an entry** that is added and never changed: `{ id, kind, object, previous, at, by, format, body }`. `id` is random; `object` names what it is about; `previous` the entries of the same object that it replaces; `by` is the user or a client. The entries of an object that no other one replaces count: one, as a rule. Two of the user (later, from two computers) are a conflict: both are shown, the object is in no chart until the user saves one that names both, and the chart says how many it leaves out for this reason, with the way to them. No clock decides.

   Reason: history, undo and later the second computer need no mechanism of their own, and nothing can be overwritten.

2. **Kinds.**

   | Kind      | About                        | Body                                                                                                                                                                                                            | Made by |
   | --------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
   | `field`   | a field                      | name, meaning, type (number, choice, text), quantity and usual unit, choices, limits of what is plausible                                                                                                       | user    |
   | `reading` | one operating point          | paper, snapshot (title, first author, year, DOI), name, why it was taken (highest power, shortest pulse, both, other), values, what the program found for each; or "no laser result"; run, version of the guide | client  |
   | `result`  | one operating point          | the same without run and findings, and whether it is checked; or `removed`                                                                                                                                      | user    |
   | `dismiss` | readings                     | one, or all of a run                                                                                                                                                                                            | user    |
   | `dataset` | a dataset                    | name, fields in order, instructions for the AI, chart (axes, unit)                                                                                                                                              | user    |
   | `member`  | dataset with paper or result | in, out, or undecided again; for a paper the PDFs that an AI may read                                                                                                                                           | user    |

3. **What counts for an operating point:** the `result` of the user if there is one, `removed` included. Otherwise the reading. P2 lies in the kinds: only an act of the user in the window writes a `result`; the service writes `reading` and nothing else, and a reading never replaces a `result`. A dismissed reading does not count.
   - **Checked** is a `result` that the user has marked as checked with the whole row in view. A `result` with a value corrected and the rest left as the AI read it is protected from the AI, and says that it is not checked.
   - Every place that shows a value shows which it is, the picture that leaves the program and the computed values included: checked, not checked, or doubtful. A computed value is checked only if all that it comes from is, and doubtful if one of them is.
4. **A value** is a number as printed, with its unit and its sign (`=`, `<`, `>`, `~`, or a range), a choice, a short text, or "not reported"; absent means nobody has looked. The number in the usual unit is computed where it is needed and never stored. A number without a unit is refused where the field has a quantity; so is a unit of another quantity.
5. **Its place:** the attachment, the MD5 of the file, the page (its number in the file and its printed label), figure or table if named. Or "by hand". No text of the paper is stored: a client's names and texts are labels of at most 80 characters (a material, a sample). The place alone is the proof; there is no field for a quotation, and the guide forbids passages in labels. Another file now: "the PDF is another one"; the user can open it, and the old place is not shown as a place in it. When the user changes a value, its place stays, marked as that of the earlier value, until they confirm or remove it.
6. **A field keeps its meaning.** Once it is used, its name can change; type, quantity and meaning cannot, and for the fields that the program computes with or fills never could. Average and peak power, incident and absorbed pump power, and an efficiency against the one, against the other and against one that is not stated are fields of their own. The first list is short and for lasers; it is data, not code.
7. **Computed:** pulse energy from average power and repetition rate; peak power only when the shape of the pulse is given; the two optical efficiencies from output and incident or absorbed pump power, each compared only with a reported one of the same basis. Only from values of the same result; a reported value comes first, and a difference of more than 10 % is shown. A sign or range is carried on, or nothing is computed.

## Reading and checking

8. **The program checks each reading** when it arrives and keeps what it found with it.
   - Refused, with every fault by field, so that the AI corrects it at once: an unknown field, a unit of another quantity or none, a page that is not there, a result of another paper, a text that is too long.
   - **Doubtful,** taken in, in the chart too, and marked with the reason: the number with its unit does not stand on the page that is named (decimal sign, spaces, powers of ten and prefixes made equal); the block or the head of the column in which it stands names another quantity ("pump power" for an output power; no name at all is no reason); the AI took it from a figure; the page has no text; it lies outside the limits of the field; two values of the same result cannot both be true (more output than absorbed pump power, their bounds considered).
   - These checks show where a number stands, never that it is the right one. The trial counts for each how often it is right; one that mostly gives false alarms goes.
9. **What enters by itself.** A client submits all results of a paper at once, as one act. The first submission for a paper enters by itself, as long as the paper holds nothing of the user. Which one is the first is decided in the act that saves it; a refused one does not count, and one that is sent again gets its first answer. Every later one, also of the same client, waits under "To look at" and is in no chart until the user takes it as a point of its own, uses it for an existing one, or dismisses it. So nothing that the user has removed or corrected comes back under a new name, and a second submission makes no second point. The guide asks for each operating point once; the trial counts points that are given twice or left out. "No laser result" is said of the paper, never ends results that are there, and does not keep the user from adding one. It is doubtful unless the service has given this client readable text of every page of every PDF that the entry of the paper names; what it has given it keeps in memory only.
10. **"To look at"** lists what is doubtful and what waits, with the way to the page. The rest needs nothing. For a chart the user can go through its points that are not checked, one after the other, before they publish it.
11. **An act of the user** on one result: mark the whole row as checked, or correct values, or remove it; correcting and checking are two acts. A corrected row stays checked only if it was and takes no value from a reading; with one it is protected and not checked until the user checks it again. It keeps the doubts of the values that were not touched, and gets those of the values it takes. A point that the user enters whole by hand is checked. It writes a `result` with exactly the row that was shown. If anything of this paper has changed since, nothing is written, the new state is shown and what the user typed stays. No act marks more than one paper as checked. Dismissing names exactly the readings that were shown, one or all of a run; one that arrives meanwhile stays; what the user has a `result` for stays.
12. A reading equal to a dismissed one or to a removed result of the same paper (values made equal, without client, run and spelling of units) is refused with "refused by the user".
13. Defaults for what is taken (the user, 2026-12-25): CW the highest output power; Q-switched and mode-locked the highest average power and the shortest pulse, one result each, or one when they are the same operating point.

Not built, but measured in the trial: a second reading by another client. Claude Code and Codex read the same papers in two separate profiles, and the lead compares.

## Datasets

14. In this package papers are put into a dataset one by one or by choosing a collection, which adds the papers that it holds at that moment; the window shows them first. A paper that comes into the collection later is not added by itself. The entry `member` of a paper names the PDFs that an AI may read, each with the MD5 of the file: the one PDF of the item, or those that the user ticks when there are several. One that is attached later, and one whose file has changed, is read only after the user has ticked it again. Rules and linked collections come after the trial; the roadmap's decisions on them stand. With a linked collection a paper that is added later comes in by itself and may be read without a question (the user, 2026-12-30).
15. A result is in the dataset when its paper is in it, it counts and it was not taken out. Taken out stays taken out, also when the paper is added again; the window says so and offers the way back.
16. **Two items with the same DOI** (normalized, same library, not in the trash; asked of Zotero by the service before a submission and by the window before it shows points, not kept in the store): one is marked as a duplicate, gets no readings and no point of its own, and leads to the item with the data. If both have data, both stay and name each other. The user can still enter a result by hand on either. No right to read passes from one to the other.

## The store

17. **Files of its own** in the plugin's folder in Zotero's data directory: `papers.sqlite` and `papers.log`. The citations' file, log and start stay untouched (P5); an older version of the plugin does not see them.
18. **Two homes for each entry.** An act adds one line with a checksum to `papers.log`, which holds the number of the act and all its entries, flushed; then the transaction of the database is committed; then the act has succeeded. The log is never shortened. At a start each side gets the acts that only the other one has. Acts are numbered without a gap: a line that cannot be read matters only while a number is missing. The database keeps the number of the act with each entry, so that a line can be written again whole. A line cut short at the end is closed off by a new line before anything is added. Its act is taken from the database when it is there. When it is not there and the database is whole and holds every other act of the log, nobody was told that it had succeeded, as after any sudden end; the window says all the same that the last act was not finished. When other acts are missing in the database too, it says that one may be lost. A damaged line elsewhere stays, and its act is written again at the end from the database. A damaged database is set aside, never deleted, and built from the log. If a number is in neither, or the database cannot be read and the last line of the log cannot either, so that its end is not known, the part stops and says so.

    - An act is whole or not there. A repair is written and flushed on the other side before anything else is written, and what was damaged is kept.
    - The same id with another body, an unknown kind or a higher format: kept, shown as such, never interpreted; the object concerned is not edited.

19. One program holds the store at a time, by the claim that the citations use, under a name of its own.
20. **Start.** The part is off by default. It and the citations start from the same beginning of the plugin, neither waits for the other, and each says its own failure.

## The service for the AI

21. Off by default, only while the part runs. An HTTP server of its own on `127.0.0.1` at a fixed port that can be set; a port in use is said, no other one is taken. MCP with the handshake, versions 2025-03-26 to 2025-11-25; another version gets 400, after which Claude Code falls back (shown).
22. **Every request:** exact `Host`, no `Origin`, a key. One key for each client, made in the settings, shown once, stored as a hash on this computer only; taking it back ends the access of that client at once. Requests larger than 256 KB are refused. The log holds the time, the client, the tool and the outcome, never a key or content.
23. **Four tools.**

    - `get_guide`: the guide of the plugin with its version, the fields, the instructions of the dataset.
    - `list_papers`: the datasets, or for one dataset its papers with title, authors, year, DOI and state (to read, read, doubtful, checked) and results.
    - `read_paper`: pages of the PDF, by numbers, at most 20 at a time, as blocks with the page's label and the MD5 of the file, taken from the file as it is now; a page without text and a file that Zotero cannot read are named as such, and there is no second way to the text; the names of the PDFs when there are several.
    - `submit_readings`: all results of a paper at once, or "no laser result". With one fault nothing is taken. Checked as in decision 8, and the version of the guide. Title, author, year and DOI come from Zotero, never from the client. It answers with the ids, what is doubtful and whether they wait, or with every fault by field. The same submission again gives the same ids.

24. **P4.** A tool answers only for papers that are in a dataset now. The plugin looks this up itself at each call and once more before the answer leaves: item in the library and not in the trash, membership, the PDF is one that the entry names, still belongs to the item, and the text comes from a file with the MD5 of the entry. A key of Zotero that is unknown, not a member, or in another library gets one and the same answer. No collection, search or other item can be asked for.
25. The text of a paper is data. The guide says so, and no tool does anything that a text could misuse beyond readings, which are marked and can be dismissed as a run.

## Order

- **1. Store, model and checks** without a window; **2. the service** on it. Both critical, one candidate each.
- **3. The view "Data":** the table with what is checked, not checked and doubtful, "To look at", the way to the page. Pictures for the user first. The act of saving is critical, the look is normal.
- **4. The chart** of power over year and the computed values.
- **5. The trial** in an isolated Zotero with the twenty papers, by Claude Code and by Codex; for it the user checks all values once, so that it is known how often an AI errs, how many errors the program and a second reading find, and what cannot be expressed; afterwards nobody has to check everything. The limits of "doubtful" follow from that. Then: rules and linked collections, export, the second computer and the synchronization, papers that are not about lasers, and the start in the daily Zotero. For that last step a store that is missing although it has been there must be noticed, as for the citations.

Left for later, with the reason: saved versions of a figure (needed before the user publishes one), rectangles in the PDF (Zotero gives them; first see whether the page is enough), citation lines in the chart, CSV back into the table.

## Interface

`src/modules/paperData/`: `contract.ts` holds every name below; tests rely on it alone.

- `openPaperStore(env): Promise<PaperStore>`; `env` has `directory`, `now`, `randomId` and `step?(point)`, called at the steps that the contract names. Fails with `PaperStoreStopped` and a reason: `locked`, `damaged`, `newer`, `no-access`, `disk-full`.
- `PaperStore`, for the window: `saveField`, `saveDataset`, `setMember`, `paper(path)` (results, readings, conflicts, and `state`, which names what was shown), `saveResult`, `check`, `dismiss(readings)`, `rows(dataset)` with `checked`, `by` and `doubts` for each row, `toLookAt(dataset)`, `history(object)`, `close`. An act on an old `state` gives `{ kind: "changed" }`.
- `ReadingPort`, all that the service gets: `guide(dataset)`, `datasets()`, `papers(dataset)`, `mayRead(paper, pdf)`, `submit(submission, now)`. It has no other function of the store.
- `inspect(points, pages, fields)` gives the faults and the doubts of decision 8.
- `convert(value, field)`, `compute(result, fields)`.
- `startPaperService({ port, keys, readings, library, text })`, with `library` and `text` as the only ways to Zotero.

## Tests

With the real files, database and HTTP server in Zotero 11; clients are the test's own requests, and for the last case Claude Code and Codex.

1. P1: the end of the program at every step of every act, and a refused write or flush: afterwards the act is whole or absent, and whoever was told "saved" finds it. Log cut at every byte of its last line, then a further act and a further start; a damaged line in the middle; database missing, damaged, older than the log; log missing, older than the database; both damaged, also when only the last line of the log is; then a second start after each repair, and an end in the middle of the repair.
2. P1: an act on an old state, for each act; two results of one paper of which one has changed; two heads made by hand: none in the rows, both shown, one save settles it.
3. P2: every function of `ReadingPort` and every request that can be formed: results, dismissals, datasets and members are byte for byte as before, and no row becomes checked. A reading of another paper's result, with a forged client, id or previous: refused.
4. P2: a reading after a `result`, equal and different: the row stays, the difference stands in "To look at". A user's act covers exactly the row shown; a reading that comes in meanwhile gives "changed". Dismissing a run leaves what the user has a `result` for. A dismissed or removed one comes again. One that arrives between showing and dismissing stays. Every value says whether it is checked, not checked or doubtful, also computed ones and in what leaves the program.
   - The checks of decision 8, with the text that Zotero gives for real papers: the number there, on the next page, beside the name of another quantity, with another unit, with another decimal sign, a space or a power of ten, in a caption, in a figure, on a page without text; a number that happens to stand on the page for something else is not claimed to be right.
   - A corrected value: the row is protected and not checked; checked only by the act for the whole row. A correction of one value keeps the doubt of another. A value taken from a waiting reading into a checked row. A computed value from one that is not checked.
   - What enters by itself: two results of one submission; a later one of the same client with the same run, another client, after a removal with a value a little different, after a result by hand: it waits and is in no chart. "No laser result" after results, results after it, with a page that has no text, with pages that the client never asked for, with one of two PDFs read, with none named. Two clients that submit at once; a submission sent again after its answer was lost.
5. P3: units, prefixes, signs, ranges, `%`, a unit of another quantity, no unit; computed values from one result only, with bounds, without the shape of the pulse.
6. P4: a paper outside, taken out between the two looks, in the trash, in another library, a duplicate by DOI, an attachment of another item, a PDF that is not named in the entry, a named one whose file was replaced, also during the reading, a page that is not there, a collection that grew: one and the same refusal, and neither title nor text in answer, error or log.
7. P4: no key, a wrong one, one taken back during a request, `Host`, `Origin`, method, type, size, version; the port is in use; the service off while the part is on.
8. P5: the part off, stopped for each reason, its files damaged, its opening hanging: the citations start, read, write and synchronize as without it, and their files are byte for byte what they are without it. The other way round: the citations stopped, hanging or off, and this part starts and works.
9. Unknown kind, higher format, same id with another body: kept, shown, not edited, and there after a rebuilding.
10. Claude Code and Codex: guide, list, read, submit, correct a fault that the plugin names.

Faults for the fault check: the commit before the log; an act that writes values that were not shown; a reading shown as checked; a reading that replaces a `result`; a later submission that enters the chart by itself; a changed file that is read; a row with one corrected value shown as checked; a number that is not on its page passed without doubt; membership looked up once at the start; an old state accepted; a failure of this part that stops the start.
