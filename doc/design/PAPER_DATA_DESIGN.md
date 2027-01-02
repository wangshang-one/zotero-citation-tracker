# Data of papers (`paper-data`, `ai-access`): design of the first package

Risk **critical** for the store, the check and the release of texts; normal for drawing and layout. This is what is built first, so that the user can try it with twenty papers before anything is hard to change. It stays in an isolated Zotero until the trial has ended.

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

That there is one plugin with three parts is `one-plugin` in the [roadmap](../../ROADMAP.md#goals). On the window:
[its design](PAPER_DATA_VIEW_DESIGN.md#decided-by-the-user); on reading and checking: [that design](PAPER_READING_DESIGN.md#decided-by-the-user).

- **`results`** (2026-12-25, agreed for now). One record is one result, not one paper. A paper has a record for the best
  result of each way of operation; the highest power and the shortest pulse are one record each. Values that follow from
  others are computed. A value links to its place in the PDF instead of keeping the text.
- **`datasets`** (2026-12-25, agreed for now). The library has one list of fields, which can be extended at any time;
  datasets choose from it. Datasets and their charts are kept and can be updated at any time, by hand or by AI, in a
  database like the citations and not in notes or files of Zotero (the user leans to it). New data are found by the rule
  of a dataset; a new result enters by itself, and what does not fit is taken out by hand. Collections and single papers
  can be linked. The user can see and edit the data as a table inside the plugin. An AI need not draw.
- **`duplicate`** (2026-12-25). A paper that is in the library twice (the same DOI) is shown as a duplicate and gets no
  data of its own.
- **`lasers-first`** (2026-12-25). The first version takes values of lasers alone; what is taken from other papers, about
  methods for instance, is decided after a trial.
- **`unchecked-counts`** (2026-12-30, in place of "count only when the user has confirmed them"). Values that an AI reads
  enter the table and the chart by themselves, marked as not checked. The program checks them, and the user looks only at
  the doubtful ones, and before publishing a chart at its points. What the user has changed or checked no AI changes.
- **`who-gets-text`** (2026-12-30). The full text of a paper may go to Claude and Codex only when the user has put the
  paper into a dataset, one by one or by collection. Once a collection is linked to a dataset, a paper that is added to
  the collection later goes to them too, without a question.
- **`trial`** (2026-12-30, 2027-01-01 and 2027-01-02). Twenty papers that the user named. Claude Code and Codex may use the
  tools of the service (`get_guide`, `list_papers`, `read_paper`, `submit_readings`, and since 2027-01-02 `see_page`, the
  picture of a page) in the copies of the trial Zotero alone.
- **`choose-kinds`** (2027-01-01). Choosing papers is the first filter, and their kind in Zotero the second: journal
  article, conference paper, thesis, patent and so on, also whether they have a DOI. Journal articles and conference
  papers are the default, because their data are worth something; theses, patents and the like are left alone even when
  they were chosen with the others, and cost no AI time. The user asks for a careful design of it.
  On 2027-01-02: preprints are chosen by default too; the choice by DOI goes; in "Choose papers" a type that is not chosen
  is not listed, what is in the dataset is greyed with its tick, and what has no PDF is greyed, empty and cannot be ticked.
- **`choose-fields`** (2027-01-01). Which data are extracted is the third filter. The data (power, energy, pulse duration
  and so on) are ticked and arranged in groups, so that the AI has a direction and does not extract everything. What was
  extracted once is on record for the paper; when other data are wanted later, the AI sees what has been done and does not
  do it again.
- **`bound-to-item`** (2027-01-01, a proposal that the user called right). Data belong to the item of Zotero, not to a dataset and not to a PDF.
- **`item-with-its-files`** (2027-01-01). What the user ticks is the item of Zotero, and all its files are in it by
  themselves; nobody ticks single PDFs. An item can hold PDFs, web pages and notes, so what has to be settled is which one
  is read. With a published version and a preprint the data of the published one count; or the newest by its date, because
  the published version may have changed the data. Normally there is one PDF: when the published version is there, the
  user deletes the preprint. The lead's reading, told to the user: this holds for files that are added or exchanged later
  too; an AI gets the PDFs alone, no web page and no note; what was read from a preprint and not checked is read again from
  the published version, and what the user has checked or changed no AI changes.
- **`version-label`** (2027-01-01). An AI can tell a preprint; data from one get a label, nothing more. When a new PDF is
  there, the paper is read again by itself and the data of the published version are taken, without a press of the user.
  The lead's reading, told to the user: where the user has checked or changed something of the paper, the new data wait
  under "To look at" instead.
- **`linked-collections`** (2027-01-01; the linking itself 2026-12-25 and 2026-12-30, above). That a paper put into a
  collection later comes into the dataset by itself is the normal way, not something for after the trial. The lead's
  reading, told to the user: to tick a collection links it, with those below it; single papers that are ticked are these
  alone; the kinds go on to filter; a paper that leaves the collection leaves the dataset when nothing was read of it, and
  stays with its data otherwise.
- **`once-then-add`** (2027-01-01). A paper is extracted once; afterwards only what is new is added: new papers, and data
  that were not asked for before. Read again as a whole is only a paper of which a PDF is new.
- **`deleted`** (2027-01-01). The data of a paper deleted in Zotero need not be kept. In the trash they are gone from
  everything that is shown and read, restored they are back; only a sure answer of Zotero counts as deleted.
- **`merged`** (2027-01-01, added to 2027-01-02). When items are merged in Zotero, the data follow to the item that stays, by themselves.
  After a merge there are only the merged data: also where one of the items had been taken out of a dataset and the other was in it,
  the paper is one and stays in.
- **`bases`** (2027-01-01). Slope efficiency (斜效率) has three columns: incident (入射), launched (耦合) and absorbed (吸收).

## Dissection

**Core.** The user can rely on what the chart says about a point: whether they have checked it or an AI has read it, with its conditions and its place in the paper; and a correction made once holds everywhere. The AI has to save work: nothing waits for the user (their decision of 2026-12-30), who looks at what is doubtful and at what they publish.

- P1. Something the user has checked, corrected or decided is lost, or changes without them.
- P2. A value that an AI has read passes for one that the user has checked, or takes the place of one.
- P3. Values of different operating points become one result, or different quantities become one axis.
- P4. An AI gets the text, or the title, of a paper that the user has not put into a dataset.
- P5. The citations suffer: their data, their start, their synchronization.

**Support.** Fields and units, the checks by the program, the table, the chart, the guide for the AI.

**Edges, with their simple answer.** No PDF, no text in it, another file than the one read: said so, the data stay. No laser result in a paper: the reading says so, and the paper is done. The item is deleted or merged in Zotero: decisions 29 and 30.

## Model

1. **Everything is an entry** that is added and never changed: `{ id, kind, object, previous, at, by, format, body }`. `id` is random; `object` names what it is about; `previous` the entries of the same object that it replaces; `by` is the user or a client. The entries of an object that no other one replaces count: one, as a rule. Two of the user (later, from two computers) are a conflict: both are shown, the object is in no chart until the user saves one that names both, and the chart says how many it leaves out for this reason, with the way to them; when one of them removes the result, that is shown too. Two removals agree and are no conflict. No clock decides. Until the package for the second computer decides otherwise, the last one in the order of the acts holds for a field and a dataset; a membership with two, or with one that is not understood, permits nothing: no reading of the paper, no place in the chart.

   Reason: history, undo and later the second computer need no mechanism of their own, and nothing can be overwritten.

2. **Kinds.**

   | Kind      | About                        | Body                                                                                                                                                                                                            | Made by |
   | --------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
   | `field`   | a field                      | name, meaning, type (number, choice, text), quantity and usual unit, choices, limits of what is plausible                                                                                                       | user    |
   | `reading` | one operating point          | paper, snapshot (title, first author, year, DOI), name, why it was taken (highest power, shortest pulse, both, other), values, what the program found for each; or "no laser result"; run, version of the guide | client  |
   | `result`  | one operating point          | the same without run and findings, and whether it is checked; or `removed`                                                                                                                                      | user    |
   | `dismiss` | readings                     | one, or all of a run                                                                                                                                                                                            | user    |
   | `dataset` | a dataset                    | name, fields in order, instructions for the AI, chart (axes, unit, scale, group)                                                                                                                                | user    |
   | `member`  | dataset with paper or result | in, out, or undecided again; a paper is in with all its PDFs (14)                                                                                                                                               | user    |

3. **What counts for an operating point:** the `result` of the user if there is one, `removed` included. Otherwise the reading. P2 lies in the kinds: only an act of the user in the window writes a `result`; the service writes `reading` and nothing else, and a reading never replaces a `result`. A dismissed reading does not count.
   - **Checked** is a `result` that the user has marked as checked with the whole row in view. A `result` with a value corrected and the rest left as the AI read it is protected from the AI, and says that it is not checked.
   - The table and the card show of every value which it is, the computed ones included: checked, not checked, or doubtful. The chart is a standard figure of the data and says nothing of it; the card that a point opens does (the user, 2026-12-31; [the chart](PAPER_DATA_CHART_DESIGN.md)). A computed value is checked only if all that it comes from is, and doubtful if one of them is.
4. **A value** is a number as printed, with its unit and its sign (`=`, `<`, `>`, `~`, or a range), a choice, a short text, or "not reported"; absent means nobody has looked. The number in the usual unit is computed where it is needed and never stored. A number without a unit is refused where the field has a quantity; so is a unit of another quantity.
5. **Its place:** the attachment, the MD5 of the file, the page (its number in the file and its printed label), figure or table if named. Or "by hand". No text of the paper is stored: a client's names and texts are labels of at most 80 characters (a material, a sample, the name of its run and of its guide). The place alone is the proof; there is no field for a quotation, and the guide forbids passages in labels. Another file now: "the PDF is another one"; the user can open it, and the old place is not shown as a place in it. When the user changes a value, its place stays, marked as that of the earlier value, until they confirm or remove it.
6. **A field keeps its meaning.** Once it is used, its name can change; type, quantity and meaning cannot, and for the fields that the program computes with or fills never could. Average and peak power, incident and absorbed pump power, and an efficiency against the one, against the other and against one that is not stated are fields of their own. The first list is short and for lasers; it is data, not code.
7. **Computed:** pulse energy from average power and repetition rate; peak power only when the shape of the pulse is given; the two optical efficiencies from output and incident or absorbed pump power, each compared only with a reported one of the same basis. Only from values of the same result; a reported value comes first, and a difference of more than 10 % is shown. A bound is carried on ("< 1 W" gives "<", and a divisor turns it round), a range too, also one that begins at zero, and an open end stays open. Where they leave no bound, or one that would have to say "at least" or "at most", nothing is computed; nor from an approximate value together with a bound or a range.

## Reading and checking

8. **The program checks each reading** when it arrives and keeps what it found with it.
   - Refused, with every fault by field, so that the AI corrects it at once: an unknown field, a unit of another quantity or none, a page that is not there, a result of another paper, a text that is too long.
   - **Doubtful,** taken in, in the chart too, and marked with the reason: the number with its unit does not stand on the page that is named (decimal sign, spaces, powers of ten and prefixes made equal; a range only when the page gives its two ends as one range, "35–86 mW", "35 mW to 86 mW", "between 35 and 86 mW", in a table when both stand there); the block in which it stands names another quantity beside it ("pump power" for an output power; no name at all is no reason; only names of quantities that can have this unit count, "pump power" alone names a pump power or a threshold of any basis, "threshold pump power", with a basis or without, a threshold only when it stands as one name (a sentence is not taken apart: that brought the false doubts of the trial), and the one that belongs to the number is the name directly after it, as in "115 W output power", otherwise the last one before it in the sentence, otherwise the next one after it); the AI took it from a figure; the page has no text; it lies outside the limits of the field; two values of the same result cannot both be true (more output than absorbed pump power, their bounds considered, also whether an end is open).
   - **What Zotero gives,** recorded from real papers: a table is one running text without rows and columns, and its units often stand only in the head or the caption. So a number in a table that has no unit beside it counts as found when it stands there complete (7.6 is; 86 is neither in 186 nor in 86.5, and "86 480" are two numbers, because two columns look like that), and nothing is said about its quantity, unit or row. The trial counts the errors of values from tables apart; if they are many, the positions of the words, which Zotero gives too, can restore the columns. A power of ten comes as digits with the style "superscript"; they are passed on as superscript characters, to the client too, so that 10⁶ is not 106. A scanned page has no blocks.
   - These checks show where a number stands, never that it is the right one. The trial counts for each how often it is right; one that mostly gives false alarms goes.
9. **What enters by itself.** A client submits all results of a paper at once, as one act. The first submission for a paper enters by itself, as long as the paper holds nothing of the user; so does one that reads such a paper again because of a new PDF (27), in place of the earlier ones. Which one is the first is decided in the act that saves it; a refused one does not count, and one that is sent again gets its first answer. Every other one, also of the same client, waits under "To look at" and is in no chart until the user takes it as a point of its own, uses it for an existing one, or dismisses it. So nothing that the user has removed or corrected comes back under a new name, and a second submission makes no second point. The guide asks for each operating point once; the trial counts points that are given twice or left out. "No laser result" is said of the paper; a later one waits too, but where it replaces another "no laser result" (27), and can only be dismissed. It never ends results; it may replace an earlier "no laser result" (27), and does not keep the user from adding one. It is doubtful unless the service has given this client readable text of every page of every PDF that it names as its source; what it has given it keeps in memory only.
10. **"To look at"** lists what is doubtful and what waits, with the way to the page. The rest needs nothing. For a chart the user can go through its points that are not checked, one after the other, before they publish it.
11. **An act of the user** on one result: mark the whole row as checked, or correct values, or remove it; correcting and checking are two acts. A corrected row stays checked only if it was and takes no value from a reading; with one it is protected and not checked until the user checks it again. It keeps the doubts of the values that were not touched, and gets those of the values it takes. A point that the user enters whole by hand is checked. It writes a `result` with exactly the row that was shown. If anything of this paper has changed since, nothing is written, the new state is shown and what the user typed stays. No act marks more than one paper as checked. Dismissing names exactly the readings that were shown, one or all of a run; one that arrives meanwhile stays; what the user has a `result` for stays.
12. A reading equal to a dismissed one or to a removed result of the same paper (values made equal, without client, run and spelling of units) is refused with "refused by the user".
13. Defaults for what is taken (the user, 2026-12-25): CW the highest output power; Q-switched and mode-locked the highest average power and the shortest pulse, one result each, or one when they are the same operating point.

Not built, but measured in the trial: a second reading by another client. Claude Code and Codex read the same papers in two separate profiles, and the lead compares.

## Datasets

14. Papers are put into a dataset one by one or with a collection, which is linked (31). A paper is in with all its PDFs, those that are attached or exchanged later too (`item-with-its-files`): the entry `member` names none, and what older entries name is not looked at. An AI hears nothing of web pages, notes and other attachments.
15. A result is in the dataset when its paper is in it, it counts and it was not taken out. Taken out stays taken out, also when the paper is added again; the window says so and offers the way back.
16. **Two items with the same DOI** (normalized, same library, not in the trash; asked of Zotero by the service before a submission and by the window before it shows points, not kept in the store): one that holds nothing itself while another one holds a result or a reading is a duplicate, gets no readings, and leads to the item with the data. The act that saves decides it, so of two that are submitted at once one is taken. If both have data, both stay and name each other. The user can still enter a result by hand on either. No right to read passes from one to the other.

## Which data are read, and what is on record

For the user's decisions of 2027-01-01 [above](#decided-by-the-user); the work is `choose-data` in the [roadmap](../../ROADMAP.md#choose-data). Discussed by Claude Opus 5.6 (lead) and Codex Astra medium, independently, and confirmed by Astra. From Astra: what is extracted apart from the columns, the coverage by PDF, fields that the user has emptied, acts on a merged paper over all its addresses. From the lead: additions beside a result, everything computed from the entries and from Zotero, nothing moved. Risk critical (P1, P4), the choice itself normal. Built: 26 to 31, still without the window in which papers, kinds, data and collections are chosen.

**Core.** What was read once is known for the paper and is not read again; what the user has checked, corrected, emptied or removed stays as it is; "the paper does not say" is never the same as "nobody has looked". **Support.** Groups, the work list, how an item of Zotero is found again after a merge. **Edges.** Zotero gives no answer: shown as before, nothing released. A file that is missing on this computer or cannot be read: nothing is asked again because of it.

26. **What a dataset asks for.** `extract` in its body: ids of fields, separate from `fields`, the columns; without it `fields` holds, as "wanted" did. A change of the columns never orders a reading, and a field that is not extracted can be a column when its values are there. Always asked, and shown so: operation mode and gain medium; what else tells two experiments apart (sample, coupler, pump) stands in the name of the result. A client sends these fields and no others: another one is the fault `not-asked`, a field without an answer the fault `unanswered`, and "not reported" is an answer. An addition (28) is asked for the fields alone that nobody has looked for.
    - Each field has a group, fixed in the code like its meaning: **Material and device** (gain medium, geometry, architecture), **Laser output** (operation mode, wavelength, output power, beam quality), **Pulses** (duration, repetition rate, energy, peak power, shape), **Pump and efficiency** (pump power, threshold, slope and optical efficiency, each incident, launched, absorbed and without a stated basis: [R5](PAPER_READING_DESIGN.md#the-rules-for-a-reader-of-papers-about-lasers)). Later: **Waveguide** (size, loss, index), **Fabrication** (method, writing pulse, speed, annealing), coupler and resonator.
    - New with it: launched pump power, slope and optical efficiency against launched power (the user's three bases).
27. **On record.** Each submission names its **sources**: the PDFs on which it rests, each with its version, `published`, `accepted`, `preprint` or `supplement`. The client judges that from the first page of each PDF, because the program cannot: published before accepted before preprint, of equals the newest by the document, else by the date added, a supplement beside it. A place has to lie in a source. It names too the PDFs that the list showed it, and the store writes them as `seen` (key and MD5), used or not.
    - **To read again.** A paper is "to read" when nothing was read, or when it has a PDF that no submission about it has seen, one that waits, was dismissed or was replaced included; the same MD5 under another key is seen. No other reason: no new guide, no new model, no file that is missing here or gives no MD5. What it shows stays until the new submission is there. Without a PDF that is there, a paper is never "to read", nothing was read or not: the list says "no-pdf". A PDF that is there and that nobody can read is seen like any other.
    - **The act.** The PDFs that are there now and those that the submission names as seen have to be the same, by key and MD5; one that came, went or changed since the list gives the fault `other-pdfs`, and the client takes the list again. Whether a PDF is new for the paper is asked by the MD5 alone. While one is not seen, no addition is taken, alone or with results (`read-again`): only a whole reading.
    - **In place of the earlier ones.** A whole reading that answers a PDF not seen before enters by itself when the paper holds nothing of the user: no checked, corrected, emptied, typed, taken or removed result, none dismissed, no addition dismissed, and none taken out of a dataset. It names in `replaces` the readings of an AI that count at this moment, under all addresses of the paper; these and their additions do not count any more and stay in the log. Nothing can be added to them while that holds. When the user dismisses the new reading, it replaces nothing any more: what it named counts again, with its additions, unless dismissed itself. One that counts replaces also what those that it names had replaced, dismissed ones included, so nothing older comes back beside it. All this is computed from the log at each look; where a reading names those of another address (30), only while both are one paper. "No laser result" never takes the place of results: then it waits, and with a source it replaces an earlier "no laser result" alone. `enters` of an older entry keeps its meaning, and one without `seen` has seen nothing, so the papers of the trial are read once more. Only an entry that is named is replaced: not by time, not by a merge, not by a submission that waits or is sent again. Where there is anything of the user, all stays as it is and the new one waits (9). Of two clients that answer the same PDF the second is a later submission and waits.
    - **The label.** A value has the version of the PDF of its place. A row in which a value comes from a preprint says "Preprint"; the card says the version at each value.
    - **For each result and field,** for every dataset alike: **found**; **not reported**, which is an answer; **left empty by the user** (a `result` has `asked` too: asked and without a value); **not looked for**. Each `reading` says which fields were asked (`asked`). What was written before does not: a field without an answer is then "not looked for", but "left empty by the user" in a `result` when any entry before it in the chain of the same result, its first reading included, has an answer for the field: it stood in the row and was taken away, and no later correction of another field undoes that, one written by this version included, whether its `asked` names the field or not. A reading of which the user took single fields is not in the chain and says nothing of the others. "Not reported" is doubtful when a page of a source was not asked for, has no text or cannot be read (`unread-pages`, as for "no laser result"). This doubt is one for the whole result: after a correction or a take it stays as long as a "not reported" is left that the user has not touched, also where only some of them came with it. "No laser result" answers every field; a paper whose PDFs cannot be used at all gets it without a source and is doubtful.
28. **Filling in.** A new kind of entry, `addition`, made by a client: paper, the result it belongs to, values, `asked`, `sources`, `seen`, doubts, run, guide. It is for data that a dataset asks for after the paper was read. It replaces nothing and is never in the chain of the result.
    - It is taken only for a field that nobody has looked for in the row as it stands now, earlier additions included; the act that saves decides it, one after the other; else the fault `already-there`. So it never touches a value, a "not reported" or an emptied field, of the user or of an AI.
    - It counts beside the entry that counts for the result when it is later than this one or named in its `beside`, and this one holds nothing of the user for the field. That is asked field by field: where the user corrects or empties the duration that an addition brought, its energy goes on to count as it was. Additions are part of the `state` of a paper: a save from a view before one gives "changed".
    - It enters by itself, also into a row that is checked or corrected: each old value keeps what it is, the new one is not checked, and the row says "checked, 2 new values". A correction writes the values of the result with the corrected ones, and names in `beside` the additions that it left alone: these stay what they are, with their PDFs and doubts, and what was checked stays checked. "Mark row as checked" writes the whole row that was shown into the result.
    - For a result that was removed or dismissed, or that waits, nothing is added. A dismissed addition does not count, and the same value again is refused (D12). The checks of D8 and the contradictions run over the row as it will stand.
    - **An experiment that nobody had entered** is a later submission: it waits (D9), unless it comes with a paper that is read again (27). When the runs of readers and checker come (`PAPER_READING_DESIGN.md`), what the checker has settled enters by itself.
    - `list_papers` says for each paper "to read", "to complete" or that nothing is missing (then, as before: read, doubtful, checked), and for "to complete" each result with its name, its values and the fields that are missing. `submit_readings` takes new results and additions in one act. Four tools, as before.
    - Read again is only a paper with a new PDF (27), as a whole (`once-then-add`). What a client sends besides is a later submission (D9).
29. **Deleted in Zotero.** Asked at each look, never written: an item that its loaded library does not have, or that is in the trash, is gone with all its results from tables, charts, counts, "To look at", "add" and every answer of the service, without a sentence; restored, all is back. A library that is not loaded, or a question that failed, is no answer: the window keeps what it showed (at its first look each address stands for itself), and an AI gets nothing. "Add" asks again in its act: when a ticked paper is gone by then, nothing is written and the new state is shown. The log keeps its lines (D18); nobody sees them. Zotero does not note that a deleted item was the twin of another one, so its data do not pass to that one. Therefore the line about two items with the same DOI (D16) says: "These items have the same DOI. Merge them in Zotero, do not delete any. The items listed below hold data."
30. **Merged in Zotero.** Also computed at each look and never written. Zotero 11 puts the other item into the trash and writes `dc:replaces` with its address on the one that stays; earlier ones are moved along, and the purge spares them (`mergeItems.mjs`, `relations.js`, read on 2027-01-01). So an address that is gone or in the trash leads to the living regular item of the same library that says it replaces it; none or more than one: as deleted. That holds for a merge that came by Zotero's synchronization too, and a restored item has its own data again (Zotero then takes `dc:replaces` away itself, `item.js`; an item that is here stands for itself also where the relation is left).
    - **Results:** those of all addresses together. Two count as one only when their values are equal (D12) and their names too; then the checked before the corrected before the read, and the others are not shown. In a dataset this is asked among the results that were not taken out of it, so one that the user took out as a double does not take the other one with it. Once the paper is shown as merged, taking a result out of a dataset is written for each equal one that is in, and putting it back for each equal one that is out; equal ones that are out stand once among what was taken out. A correction or a removal is done on each of them, with its own other values, places and checks, so that none comes out instead and each is right if the merge is undone; a check is given to the one that was shown alone. All others stay. While a merged paper shows results of more than one of its addresses in a dataset and one of them is not checked, "To look at" says once that the paper was merged and that two results may be one; otherwise there is nothing to decide, and the merge alone puts no paper there. An entry about a result that exists goes on to name the address under which this result was made, also after a correction, so a restored item has its results again as they are then. New results name the item that stays.
    - **Memberships:** in the dataset when one of the addresses is in; the results taken out stay out. "Out" was said of an item that the user did not want twice, so it does not hold for the paper that stays. An act on the merged paper (taking it out) is written for every one of its addresses, those without an entry too, in one act: nothing comes back through another address, neither by an older entry nor by a link (31), also after the merge is undone. A merged paper that is not in, and of which one address was taken out, stands once, under the item that stays, among the papers taken out, and "add" proposes it as such, without a tick. The addresses are part of the `state`, and are asked anew at each of the looks of D24, that of the store included. One function answers all of them without waiting: a loaded library has all its items with their relations in memory (`Zotero.Items.getLoaded`, `getRelationsByPredicate`; `dataObjects.js`, `dataObject.js`, read on 2027-01-02), so the last look finds a second claimant, or an item that is here again, as the first one does. `list_papers` puts the results together before it waits for the files the last time: a paper whose addresses are not the same any more at the release is left out of this answer, and counted as left out while it still counts for that (D24). For an address that is absent or in the trash, and only then, the items of its library are gone through for one that says it replaces it. An act whose look gets no answer takes each address for itself, so for what was shown as merged it is "changed" and writes nothing.
    - **PDFs:** those of the item that stays now. A PDF of the same bytes is seen, whatever its key; one of the same text and other bytes that Zotero kept in the merge is a new one and is read once. A merge replaces nothing by itself: what two items brought stays, each (27).
    - D9's "first submission" and D16's twins are decided over all addresses. Merges are resolved before equal DOIs.
31. **Linked collections** (`linked-collections`). A dataset names the collections that are linked, each by library and key, in its body beside rule and data, written in the same act.
    - **In the dataset** is a paper that the user put in by itself, that lies now in a linked collection or in one below it, or that came so and is kept (next point). What the user took out is out, whatever else holds, until it is put in again. It is computed at each look and at each of the looks of D24, never from what an earlier list found. A collection that is deleted or in the trash links nothing, and nothing goes through it: a paper is in by a link when the linked collection, the one in which the paper lies and every one between them are out of the trash (Zotero marks each by itself, and one below can be restored alone). What lies above the linked collection does not count; a library that is not loaded is no answer, and nothing of it is released.
    - **Kept.** The act that takes the first reading, addition or result of the user for a paper that is in by a link alone writes with it that the paper is in, as `kept`. So it stays with its data when it leaves the collection, and goes on to be read for data that are asked later. One of which this dataset got nothing leaves; results that another dataset brought stay with the paper there. A list or a refused submission writes nothing.
    - **Twice linked, unlinked, merged.** A paper in two linked collections is in once. To unlink takes out what is in by that link alone; single papers and kept ones stay. Merged items go by 30: in when one address is in, out when the paper was taken out.
    - Links, and what they bring, are part of the state of the memberships: an old window gets "changed" when a link was changed, not when a paper came. Each list goes through a linked collection once; a single question asks for this paper alone.

**Tests, beside those of part c.** Each state of 27 from each kind of entry, old entries included; an addition against a reading, a corrected, a checked, an emptied, a removed, a dismissed result, and one that is saved by the user meanwhile; two clients that add the same field at once, with other values; a correction of another field beside an addition, and one saved from a view before it; two results of which one lacks a field; a second PDF that comes before the first reading, between list and submission, and after it, with nothing of the user and with each thing of the user; a preprint exchanged for the published version, under the same key and under another; the same bytes under another key; a file missing here that another computer has read; no PDF that can be used; a reading anew that waits, is dismissed, is sent again; two clients that read anew; a reading anew for one dataset and what another one asks besides; a row checked after an addition; killed at every step, rebuilt from the log. Trash, erase, restore, a library not loaded, a question that fails; merge here, merge that arrives by synchronization before and after the start, chain of three, undone, both with data, one in and one out, PDFs joined with the same and with other bytes; taken out after the merge, then undone, also during a request; equal values under other names; the shown one of two equal ones removed; an AI that asks for the old address. In a real Zotero 11, with its own merge.

Faults: a paper asked for again although no PDF is new; a new PDF that came during the reading taken for seen; anything of the user replaced by a reading anew; readings replaced that the entry does not name; a dismissed reading that goes on to replace; results gone for a "no laser result"; a value of an addition over one of the user; an emptied field filled, also one that was emptied before this version; an unchecked value in a row shown as checked; "not looked for" shown as "not reported"; a paper in the trash in a chart or an answer; a failed question taken for deleted; an attachment released that is no PDF of the item now, or through the address of an item whose merge was undone; a result lost in a merge; a value that lost its check, or got one, by the correction of another.

## The store

17. **Files of its own** in the plugin's folder in Zotero's data directory: `papers.sqlite` and `papers.log`. The citations' file, log and start stay untouched (P5); an older version of the plugin does not see them.
18. **Two homes for each entry.** An act adds one line with a checksum to `papers.log`, which holds the number of the act and all its entries, written and flushed in one call (Gecko flushes only the bytes of the same call: `IOUtils::WriteSync` of ESR 153, on which Zotero 11.0 is built, read on 2026-12-31); then the transaction of the database is committed; then the act has succeeded. The log is never shortened. At a start each side gets the acts that only the other one has. Acts are numbered without a gap: a line that cannot be read matters only while a number is missing. The database keeps the number of the act with each entry, so that a line can be written again whole. A line cut short at the end is closed off by a new line before anything is added. Its act is taken from the database when it is there. When it is not there and the database is whole and holds every other act of the log, nobody was told that it had succeeded, as after any sudden end; the window says all the same that the last act was not finished. When other acts are missing in the database too, it says that one may be lost. A damaged line elsewhere stays, and its act is written again at the end from the database. A damaged database is set aside, never deleted, and built from the log. If a number is in neither, or the database cannot be read and the last line of the log cannot either, so that its end is not known, the part stops and says so.

    - An act is whole or not there. A repair is written and flushed on the other side before anything else is written, and what was damaged is kept.
    - The same id with another body, an unknown kind or a higher format: kept, shown as such, never interpreted; the object concerned, with two bodies the objects of both, is not edited.

19. One program holds the store at a time, by the claim that the citations use, under a name of its own, and by the lock of the database against another program. Two Zoteros never meet here: the second one on a data directory stops at its start, before it loads plugins, because the first one holds `zotero.sqlite` ("databaseInUse" in `zotero.js` of 11.0, read on 2026-12-31). So the lock is a second defence, and none is needed while `papers.sqlite` is missing or replaced. What an opening repairs and goes on from is what the files hold once the store is held; the look before that only decides whether it stops.
20. **Start.** The part is off by default. It and the citations start from the same beginning of the plugin, neither waits for the other, and each says its own failure. Zotero does not call the plugin when it quits; it takes the network down, waits for every open database and is ended by force after a minute (measured on 2027-01-02). So this part asks at its start to be closed as soon as the quit is sure, before the network goes (`AsyncShutdown.appShutdownConfirmed`): a server that is stopped later never hears that it has.

## The service for the AI

21. Off by default, only while the part runs. An HTTP server of its own on `127.0.0.1` at a fixed port that can be set; a port in use is said, no other one is taken. Whether it is in use is asked with a connection before the start: on Windows a second listener starts beside some others without an error, and then either may get a request (measured on 2026-12-31). MCP with the handshake, versions 2025-03-26 to 2025-11-25; another version gets 400, after which Claude Code falls back (shown).
22. **Every request:** exact `Host`, no `Origin`, a key. One key for each client, made in the settings, shown once, stored as a hash on this computer only; taking it back ends the access of that client at once. Requests larger than 256 KB are refused. The log holds the time, the client, the tool and the outcome, never a key or content. An error of the store, of Zotero or of the plugin reaches neither the client nor the log with its own words, because they can hold a title or a path.
23. **Five tools.**

    - `get_guide`: the guide of the plugin with its version, the fields, the instructions of the dataset.
    - `list_papers`: the datasets, or for one dataset its papers with title, authors, year, DOI its PDFs with title, date added and MD5, the newest first, state (28) and results.
    - `read_paper`: pages of the PDF, by numbers, at most 20 at a time and those past the last page left out, with the number of pages, as blocks with the page's label and the MD5 of the file, taken from the file as it is now; a page without text and a file that Zotero cannot read are named as such, and there is no second way to the text; the names of the PDFs when there are several.
    - `see_page`: one page of the PDF as a picture ([V1 to V7](PAPER_READING_DESIGN.md#the-picture-of-a-page)), released like its text.
    - `submit_readings`: all results of a paper at once, or "no laser result". With one fault nothing is taken. Checked as in decision 8, and the version of the guide. Title, author, year and DOI come from Zotero, never from the client. It answers with the ids of the entries and of the results, what is doubtful and whether they wait, or with every fault by field. The same submission again gives the same ids.

24. **P4.** A tool answers only for papers that are in a dataset now. What a client names is looked up among these papers and nowhere else. The plugin asks at each call and once more before the answer leaves: item in the library and not in the trash, membership, the PDF belongs to the item and is not in the trash, and the text comes from a file with the MD5 that the answer names. The last look waits for nothing: membership, library and key are asked in one step with the sending. The store asks the same directly before it writes a submission. A submission is compared with a file that has the MD5 of its place and with no other; when it is another one now, the fault is `other-pdfs` and says nothing of its content. A key of Zotero that is unknown, not a member, or in another library, an attachment that is no PDF of the paper and a picture of a page that is not there get one and the same answer. No collection, search or other item can be asked for. Zotero reads the bytes of a PDF and its MD5 one directly after the other for the text that it makes (`xpcom/pdfWorker/manager.js` and `xpcom/sdt.js` of 11.0, read on 2026-12-31), and takes a file with the same place, size and time as unchanged. So the plugin takes the MD5 from the bytes of the file itself, before the text is read, after it, and before an answer that names the file leaves. A file that is exchanged and put back within one of these moments is beyond this.
25. The text of a paper is data. The guide says so, and no tool does anything that a text could misuse beyond readings, which are marked and can be dismissed as a run.

## Order

- **1. Store, model and checks** without a window; **2. the service** on it. Both critical, one candidate each.
- **3. The view "Data":** the table with what is checked, not checked and doubtful, "To look at", the way to the page. Pictures for the user first. The act of saving is critical, the look is normal.
- **4. [The chart](PAPER_DATA_CHART_DESIGN.md)** of power over year and the computed values.
- **5. The trial** in an isolated Zotero with the twenty papers, by Claude Code and by Codex. The models check each other's values ([`who-checks`](PAPER_READING_DESIGN.md#decided-by-the-user), in place of one check of all values by the user), so that it is known where an AI errs, what the program and a second reading find, and what cannot be expressed. Still to be counted from the two readings: errors by field and by source (text, table, figure), false alarms, results left out or twice. The limits of "doubtful" follow from that. Then: rules and linked collections, export of the values, the second computer and the synchronization, papers that are not about lasers, and the start in the daily Zotero. For that last step a store that is missing although it has been there must be noticed, as for the citations.

Left for later, with the reason: saved versions of a figure (needed before the user publishes one), rectangles in the PDF (Zotero gives them; first see whether the page is enough), citation lines in the chart, CSV back into the table.

## Interface

`src/modules/paperData/`: `contract.ts` holds every name below; tests rely on it alone.

- `openPaperStore(env): Promise<PaperStore>`; `env` has `directory`, `now`, `randomId` and `step?(point)`, called at the steps that the contract names. Fails with `PaperStoreStopped` and a reason: `locked`, `damaged`, `newer`, `no-access`, `disk-full`.
- `PaperStore`, for the window: `saveField`, `saveDataset`, `setMember`, `paper(path)` (results, readings, conflicts, and `state`, which names what was shown), `saveResult`, `check`, `dismiss(readings)`, `rows(dataset)` with `checked`, `by` and `doubts` for each row, `toLookAt(dataset)`, `history(object)`, `close`. An act on an old `state` gives `{ kind: "changed" }`.
- `ReadingPort`, all that the service gets: `fields()`, `datasets()`, `papers(dataset)`, `members()`, `isDuplicate(paper, twins)`, `submit(submission, now)`. It has no other function of the store.
- `inspect(points, pages, fields)` gives the faults and the doubts of decision 8.
- `textBlocks(blocks)` makes the text of a page from what Zotero gives; `convert(value, field)`, `compute(result, fields)`.
- `serviceContract.ts` holds the names of package 2: `startPaperService({ port, keys, readings, library, text, note })`, with `library` and `text` as the only ways to Zotero; the tools, their answers and refusals; `createPaperPart`, which opens the store and starts the service by the settings and gives up a start that hangs; and its place in the plugin.

### Decisions 26 to 28 (with the kinds of papers: [part c](PAPER_DATA_VIEW_DESIGN.md), c1)

```ts
// contract.ts
export type FieldGroup = "material" | "output" | "pulses" | "efficiency"
FieldBody: group?: FieldGroup // each of FIRST_FIELDS has one; a field of the user without one stands under "Other data"
FIRST_FIELDS + "launched-pump-power", "slope-efficiency-launched", "optical-efficiency-launched" // and "incident" says incident alone: its meaning, and its labels without "launched"
ComputedField + "optical-efficiency-launched"
export const ALWAYS_FIELDS: ObjectId[] // ["operation-mode", "gain-medium"]
DatasetBody: extract?: ObjectId[] // each once, known fields; absent: `fields`
DatasetBody: collections?: string[] // decision 31, the later part: `users/<id>/collections/<KEY>` or `groups/<id>/collections/<KEY>`; MemberBody "in": kept?: true
export function extractOf(body: DatasetBody): ObjectId[] // ALWAYS_FIELDS first, then the others, each once

export interface Source extends PdfFile { version: "published" | "accepted" | "preprint" | "supplement" }
ReadingBody: asked?: ObjectId[]; sources?: Source[]; seen?: PdfFile[]; replaces?: EntryId[] // absent in what was written before; `replaces` only with `enters`
ResultBody (not "removed"): asked?: ObjectId[]; beside?: EntryId[]
EntryOf<"addition", AdditionBody> // the object is the entry's own id; the one entry besides `reading` that ReadingPort writes
export interface AdditionBody { paper: PaperPath; result: ObjectId; values: Values; asked: ObjectId[]; sources: Source[]; seen: PdfFile[]; doubts: Doubt[]; run: string; guide: string }

Row: added: ObjectId[] // fields whose value comes from an addition and is not checked; `point` and `doubts` hold them too
Row: known: Record<ObjectId, "found" | "not-reported" | "empty"> // a field that is not in it: nobody has looked
Row: versions: Partial<Record<ObjectId, Source["version"]>> // of the source in which the place of the value lies
Row.state: "checked" only when the result is and `added` is empty; a row with a checked result and `added` has `checkedBefore: true`
  // one field on the card: in `added`, not checked; any other as the result, checked when `state` is "checked" or `checkedBefore` is there; a computed one is not checked while one that it comes from is not (D3)
export function missingOf(row: Row, extract: ObjectId[]): ObjectId[] // nobody has looked
PaperModel.isNew(paper, pdfs: PdfFile[]): boolean // one of these was seen by no submission, by MD5 (27); false without any

Submission: dataset: ObjectId; additions: { result: ObjectId; values: Values }[]; sources: Source[]; seen: PdfFile[]
PaperNow: pdfs: PdfFile[] // the PDFs of the item now that are there, by key and MD5; `pages` of the sources alone
  // at least one of points and additions, or "no laser result" alone; `sources` is empty only with that; the store takes `asked` from `extractOf` of the dataset in the act
FaultReason + "not-asked" | "unanswered" | "already-there" | "other-pdfs" | "read-again" | "no-such-result" // the last for one of another paper, removed, dismissed, waiting, locked, in conflict or unknown, all alike
Fault: addition?: number // index in `additions`, then `point` is null
SubmitAnswer "taken": additions: { entry: EntryId; doubts: Doubt[] }[] // `waits` is said of the points alone
PaperStore.dismiss(readings) // takes additions too; PaperStore.runs names them in `readings`
SaveResult, check: as before; the store sets `asked` and `beside` itself: a field of an addition whose value and place stand in `point` as the view showed them stays with its addition; any other counts as corrected

// serviceContract.ts
GuideAnswer.fields: those of the dataset alone when one is named, with `group`; `wanted` goes
ReadingPort.papers(dataset, pdfs?: ReadonlyMap<PaperPath, readonly PdfFile[]>) // the PDFs that are there at this look; only with them it can say "to-read" of a paper that was read
PapersAnswer.papers[].state: + "no-pdf" // none is there, whatever was read before; what is missing stays in `missing`
PapersAnswer.papers[].state: + "to-complete" // comes after "to-read" and before "doubtful" and "checked"
PapersAnswer.papers[].pdfs: { key; name; added: string; md5: string }[] // the newest first; a file that is not there is not in it
PapersAnswer.papers[].results[]: id: ObjectId; missing: ObjectId[]
PapersAnswer.papers[].results[].preprint?: true
SubmitInput: additions?: { result: string; values: … as in points }[]; sources: { key, md5, version }[]; seen: { key, md5 }[] // `seen`: `pdfs` of the list
```

- One submission is one act, with new results and additions; with one fault nothing is taken.
- The same submission again gives the first answer, additions included.
- A value that an addition brings with "not reported" needs no place, as in a reading. "Not reported" while a page of a source was not given to this client, has no text or cannot be read gives the doubt `unread-pages` once for the result or addition.
- In the act, in this order: member of this dataset and readBy; the first answer again; duplicate; the PDFs as they are now against `seen`; the checks; each addition against the row as it stands now; what is replaced; `admitted`; the writing.
- What was written before stays as it is and is read: `slope-efficiency-incident` of an old reading keeps its id.

### Decisions 29 and 30 (after it, a candidate of its own)

```ts
// serviceContract.ts
export type PaperPlace = { kind: "here" } | { kind: "gone" } | { kind: "merged"; into: PaperPath } | { kind: "unknown" }
PaperPlaces = ReadonlyMap<PaperPath, PaperPlace>
PaperLibrary.places(papers: PaperPath[]): PaperPlaces // at once: every address asked, and all that are replaced by a living item asked or found
// contract.ts
PaperStore, ReadingPort: a look gets the places of the papers that it is about, an act asks for them itself (`PaperPlaceLook`); left out: each stands for itself
```

### Decision 31 (linked collections)

What is asked of Zotero in one look, at once and without waiting, are the addresses (29, 30) and with them what the linked collections hold.

```ts
// contract.ts
export type CollectionPath = string // the path of its library, `/collections/<KEY>`; the personal library before its first synchronization too (`users/local/…`); once the library has another path, a link with the old one gets no answer, as its papers do: nothing is released by it, and the collection is ticked again
DatasetBody, Asks, Proposal, DatasetView: collections?: CollectionPath[] // each once; absent: none. `Asks` without it leaves the links as they are
MemberBody "in": kept?: true // written by the program, never by the window; "add" and "Read anyway" write without it
PaperMember: by: "itself" | "link" // "link": through a linked collection alone; `kept` is "itself"
PaperMember: shown: string // names `by` and the addresses of the paper at this look
setMembers: members[]: shown?: string // of the paper as the user saw it; another one in the act: nothing is written ("changed")
PaperStore.membership(dataset, look?, collections?) // with `collections`: as it would be with these links in place of those on record; nothing is written. The proposal and "add" both take it, so what is shown and what is written come from one computation
AddSource: collections?: CollectionPath[] // the links that the proposal is to have; when the user changes them, it is asked for again and keeps the ticks that the user has set
ProposedPaper: by: "itself" | "link" | null // how it would be in, from the computation
ProposedPaper: own?: true // the user has ticked this paper by itself; set by the window, kept when the links change
  // "add" writes "in" for each that is `own`, also where a link brings it, so it stays when the collection is unlinked; nothing for a ticked one that comes by link alone; "out" for one that would come by link and is not ticked
ProposedPaper: shown: string // the same, as it would be with the links of the proposal; "add" sends it for each paper, and the act compares it with the links that it writes
export interface PaperLook {
  places: PaperPlaces
  linked: ReadonlyMap<CollectionPath, readonly PaperPath[] | null> // of each that was asked; null: no answer. One that is deleted, in the trash or not there: []
}
export type PaperLooks = (papers: PaperPath[], collections: CollectionPath[], only?: PaperPath[]) => PaperLook
  // `PaperLook` takes the place of `PaperPlaces` in the looks, `PaperLooks` that of `PaperPlaceLook` in the acts (`PaperNow.look` in place of `places`); left out: each address stands for itself and nothing is linked
ReadingPort.links(dataset?): CollectionPath[] // at once, like `members`, for the last look, which cannot wait for `datasets()`
SaveResult, and the change of PaperStore.check: dataset?: ObjectId // where the user is; the desk always gives it

// serviceContract.ts
PaperLibrary.look(papers, collections, only?): PaperLook // in place of `places`: the addresses asked, every paper found in the collections, and what these replace
  // with `only`, `linked` is asked from these papers: their own collections and those above against the links; the collections are not gone through
```

- **Members** of a dataset are the addresses with an entry "in", and the papers of `linked` for which none of their addresses has an entry "out" that stands (an entry "in" of another address wins, 30). "Undecided" that the user has written says nothing, so the link counts; entries that contradict each other or that this version cannot read permit nothing (D1), the link included. Both in the order: with an entry first, as today, then by link in the order of the look.
- **No answer** for a collection: the desk, and it alone, keeps what its last look had for it, as with the addresses; for the service nothing of it is a member.
- **`kept`** is written in the same act as the first reading, addition or result of the user for the paper in this dataset, when its member is `by: "link"` at the look of that act, once for each address that an entry of the act names, so each is right when a merge is undone. "No laser result" is a reading too. Nothing else writes it. A correction or a check of data that another dataset brought is a result of the user in the dataset in which it was made, which the act names and the store never guesses.
- **Taken out, put back.** "Out" is written for each address of the paper, however it is in (30). Put back: "in", by itself.
- **A result taken out or put back** sends the `shown` of its paper, which the act compares as for the paper itself: merged with another one meanwhile, an equal result that the user did not see would go with it.
- **The proposal rests on the state that the user saw** when the window for adding was opened: `propose` takes that view each time, also when the links change, and answers "changed" (`Promise<Proposal | "changed" | null>`) when the memberships have another state by then. So links that were taken away elsewhere do not come back with "Add".
- **A paper that comes by link and of which Zotero gives no answer** stands in the proposal ticked, because it is in, and can be unticked: to take it out needs no title and no metadata, but its membership and addresses must still match `shown`, or it is "changed". Any other without an answer cannot be ticked, as before.
- **`state` of the memberships:** the links as they stand in the body, with rule and data; papers that are in by link are not in it, so one that comes changes nothing for an open window. An act on a shown paper (take out, "Read anyway", "out" and "in" with "Add") sends its `shown`: one that left the collection or was merged meanwhile gives "changed", and nothing is written of an address that the user did not see.
- **"Add"** writes links, rule, data and papers in one act. Papers that are ticked through a collection are not sent, those ticked by themselves are; one that the user unticked in a linked collection is sent as "out".
- A list goes through each linked collection once at each of its looks; `read_paper` and `submit_readings` ask for their paper alone, at each of the looks of D24, that of the store included. A library whose items or collections are not loaded, and a question that fails, give no answer.

**Cases.** In by link; in one below it; below a collection in the trash; in two linked collections, one unlinked; moved out before the reading, after it (kept), between list and submission, and between the last look at a file and the answer; taken out, then the collection linked again, unlinked and linked; out at one address and merged into one that is in by link, and the other way round; a merged item whose survivor alone lies in the collection; a paper in by link in A and by itself in B; the library not loaded; the collection deleted, restored, erased; a group library; the rule and a linked paper that does not fit, then does; `always` for a linked paper (that is an "in" by itself); a linked paper without a PDF; first reading, addition, "no laser result", result by hand, correction, refused submission, the same submission again, each with `kept` or without; an act on a linked paper that left its collection, or was merged, since it was shown, also one of a collection that is linked in the same act; two "in" and "out" that contradict each other, and an entry of a later version, with a link; a correction of equal results of a merged paper, then the merge undone; killed at every step; 5,000 papers in one collection: a list and one page each answered without a noticeable wait, measured.
Faults: the links asked once at the start; "out" overruled by the link; a collection without an answer taken as empty in the window or as full for the service; papers of a deleted collection still read; a link that fills a contradiction; `kept` written by a list or a refused submission, in an act of its own, or for every dataset; a paper that came by link changes `state`; rule or links lost when columns are saved; "out" of a merged paper written only where an entry is; an act on a result without its paper as it was seen; a proposal on a newer state with the links of the older one; a linked paper without an answer shown as not in.

## Tests

With the real files, database and HTTP server in Zotero 11; clients are the test's own requests, and for the last case Claude Code and Codex.

1. P1: the end of the program at every step of every act, and a refused write or flush: afterwards the act is whole or absent, and whoever was told "saved" finds it. Log cut at every byte of its last line, then a further act and a further start; a damaged line in the middle; database missing, damaged, older than the log; log missing, older than the database; both damaged, also when only the last line of the log is; then a second start after each repair, and an end in the middle of the repair.
2. P1: an act on an old state, for each act; two results of one paper of which one has changed; two heads made by hand: none in the rows, both shown, one save settles it.
3. P2: every function of `ReadingPort` and every request that can be formed: results, dismissals, datasets and members are byte for byte as before, and no row becomes checked. A reading of another paper's result, with a forged client, id or previous: refused.
4. P2: a reading after a `result`, equal and different: the row stays, the difference stands in "To look at". A user's act covers exactly the row shown; a reading that comes in meanwhile gives "changed". Dismissing a run leaves what the user has a `result` for. A dismissed or removed one comes again. One that arrives between showing and dismissing stays. Every value says in the table and on the card whether it is checked, not checked or doubtful, also computed ones; the chart says nothing of it (D3).
   - The checks of decision 8, with the text that Zotero gives for real papers: the number there, on the next page, beside the name of another quantity, with another unit, with another decimal sign, a space or a power of ten, in a caption, in a figure, on a page without text; a number that happens to stand on the page for something else is not claimed to be right. The text is a recording of Zotero 11; where no paper at hand has the case, Zotero has read a page that was made for it, and the test says so.
   - A corrected value: the row is protected and not checked; checked only by the act for the whole row. A correction of one value keeps the doubt of another. A value taken from a waiting reading into a checked row. A computed value from one that is not checked.
   - What enters by itself: two results of one submission; a later one of the same client with the same run, another client, after a removal with a value a little different, after a result by hand: it waits and is in no chart. "No laser result" after results, results after it, with a page that has no text, with pages that the client never asked for, with one of two PDFs read, with none named. Two clients that submit at once; a submission sent again after its answer was lost.
5. P3: units, prefixes, signs, ranges, `%`, a unit of another quantity, no unit; computed values from one result only, with bounds, without the shape of the pulse.
6. P4: a paper outside, taken out between the two looks, in the trash, in another library, a duplicate by DOI that is in no dataset itself, an attachment of another item, an attachment that is no PDF, one in the trash or moved to another item, also between the two looks, a picture of a page that is not there, a paper that lies in a collection that is not linked: one and the same refusal, and neither title nor text in answer, error or log. A paper or a key taken back while the last question to Zotero is under way, and while a submission waits for the store.
7. P4: no key, a wrong one, one taken back during a request, `Host`, `Origin`, method, type, size, version; the port is in use; the service off while the part is on.
8. P5: the part off, stopped for each reason, its files damaged, its opening hanging: the citations start, read, write and synchronize as without it, and their files are byte for byte what they are without it. The other way round: the citations stopped, hanging or off, and this part starts and works.
9. Unknown kind, higher format, same id with another body: kept, shown, not edited, and there after a rebuilding.
10. Claude Code and Codex: guide, list, read, submit, correct a fault that the plugin names, submit the same again. Codex has done the reading part (2026-12-31). Both clients let a tool that writes run only with the yes of the user, so the rest is done with the user, before package 3 gives the window in which the part can be switched on; until then the plugin offers no control to switch it on.

Faults for the fault check: the commit before the log; an act that writes values that were not shown; a reading shown as checked; a reading that replaces a `result`; a later submission that enters the chart by itself; a changed file that is read; a submission compared with a changed file; a row with one corrected value shown as checked; a number that is not on its page passed without doubt; membership looked up once at the start; an old state accepted; a failure of this part that stops the start.
