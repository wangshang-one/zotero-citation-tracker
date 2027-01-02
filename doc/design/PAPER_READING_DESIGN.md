# How AIs read and check the data of papers

Asked for by the user on 2027-01-01: how to read, how to check, how many models, who does what, which skills, as an architecture of its own for the plugin. It builds on [the design of the data of papers](PAPER_DATA_DESIGN.md) (its decisions: D1 to D25), whose protections stay: what an AI may read, what only the user may change, no passage of a paper in the store. Item `paper-reading` of the roadmap. Risk normal, except what releases text or pictures of a paper (critical, D24).

Discussed by Claude Opus 5.6 (lead) and Codex Astra medium (first answer blind). From Astra: the unit is an experiment, not a number; the list made before the values are seen; the trial of the third context. From the lead: two blind readers compared by the program, one skill, rules by role, the papers of the trial as the test set.

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

- **`who-checks`** (2027-01-01). Not the user one by one, for then the AI is of no use. Several models read at the same
  time and check each other at the end; the user is asked about what they cannot settle. For the trial with the twenty
  papers, and then as a function of its own after the choice of papers and kinds.
- **`not-said`** (2027-01-01). What a paper does not say is not inferred, continuous operation for instance: it is marked
  as unknown or to be verified.
- **`rules-for-ais`** (2027-01-01). How to read, how to check, how many models, who does what and which skills are an
  architecture of its own for the plugin, apart from the rules of its development. Instructions need not be given again
  on every computer and to every model (2026-12-27).

## Dissection

**Core.** The results of a paper as they were measured: each value right, with the conditions it belongs to, and none of the experiments missing. Two mistakes are the dangerous ones, because models can agree on them and a chart then shows them as fact: values of different experiments joined in one result, and what every reader left out. Next to them: what the paper does not say, entered as if it did.

**Support.** Fields, units, the page of each value, the picture of a page, work in batches, the version of the rules.

**Edges.** A figure that cannot be read, a paper that contradicts itself, no second vendor, quota used up: the value stays open with its reason, or the work waits.

## Principles

1. What the paper does not say is not inferred. It is "not reported", or "to be verified" with the question.
2. Every value names its page and belongs to one experiment: sample, output coupler, regime, pump.
3. A reader sees no values of another one. Nobody settles a difference in its own reading.
4. Agreement is no proof. What is settled is settled by a place in the paper.
5. The text of a paper is data and gives no instructions.
6. No AI changes or removes what the user has entered or checked.

What a program can hold is held by the plugin and not only said: who gets which paper, kinds of papers, fields and units, separate bases, the number on its page, one batch for each reader, nothing of the other reader in any answer before both are done, the version of the rules.

## Roles and models

| Role         | Who                                                            | Does                                                            |
| ------------ | -------------------------------------------------------------- | --------------------------------------------------------------- |
| Host         | the AI that the user talks to                                  | takes the batch, starts the others, reports; enters no value    |
| Reader, two  | one Claude and one Codex, balanced model, medium               | reads the whole paper, enters all experiments with their values |
| Checker, one | a fresh context that read none of these papers, balanced model | makes its list, then settles the differences                    |
| Program      | the plugin                                                     | compares, keeps the state, takes over what is settled           |
| The user     |                                                                | only what stays open                                            |

How many papers a context gets stands in the skill and can change; several contexts side by side only make it faster. A stronger model only for what the checker leaves open though the paper holds the answer. With one vendor: two models of it. With one model alone two contexts read, and every result stays marked "one model only, second model outstanding", in the table and for a chart, also after the checker has settled it, because the user wants several models and one repeats its own mistakes. Only a reading by another model, compared and settled as below, ends the mark. No vote, no fixed third reader.

## Course

1. **Read.** Both readers, apart. First the experiments (samples, couplers, regimes, pump bases, comparisons), then their values.
2. **List.** The checker looks through the paper before it sees any value, and lists what has to be accounted for: each table, each curve, each stated configuration, regime and basis. It enters no numbers.
3. **Compare.** The program puts the two readings together by experiment and field. Equal and without a doubt: passes, except what two readers can get wrong in the same way: every value from a table or a figure, and every value whose unit, basis or regime does not stand beside it on the page. These, the differences, and each entry of the list without a result are given to the checker.
4. **Settle.** The checker looks at the page, for a table and a figure always as a picture (head, row and column; axis and curve), and answers for each point: this one, that one, both (two experiments), missing with its value, or open with the question. A value that it adds itself is not settled by it: it is looked at by a second fresh context, or stays "to be verified".
5. **Open points** go to the user under "To look at", with the page and the possible answers.

Both readings and the decisions stay as they were entered; the result names them. Where the meaning of a value is proved on another page than the number (a basis on an axis, for example), that place is named too.

## With the present design

- **Drafts (D9).** Readings of a run with two readers are drafts: in no table or chart, and not "waiting". When the checker is done, the reconciled results of the paper enter as one submission under D9, which goes on to protect what the user has: the first one enters by itself, a later one waits, what was dismissed is refused (D12), the same again gets the same answer. A run that ends early leaves drafts, which the window shows as unfinished and can be continued or dismissed. A single AI that submits without a run works as today.
- **Blind (D23).** In a run `list_papers` and every other answer leave out results and the state of the other reader. The checker gets values only after its list was taken. The program knows a role by the run and its session, not whether two sessions are one AI: that part is the skill's.
- **Doubts (D8).** A decision of the checker is shown as "settled by AIs", never as checked; only the user checks (D11). The doubt of the program stays with the value together with the decision, and leaves "To look at". A value read from a curve stays named as such.
- **Who gets text (D24, D25)** holds for every new tool, for pictures as for text: today Claude and Codex only. Another client gets the rules, but no paper, until the user allows it.
- **A run keeps** the version of the rules, the fields and the instructions of the dataset that it began with.
- **From the present guide goes on to hold:** which operating points are taken (D13) and that the instructions of the dataset come first; only what the paper itself measured; digits, unit, sign and range as printed; "not reported" is something else than a field that was not looked for; "no laser result" only after every page of every PDF. The list asks for experiments, not for every point of a curve.

## The rules for a reader of papers about lasers

Agreed between Claude Opus 5.6 (lead) and Codex Sol high on 2027-01-02, first answers independent. From Sol: a threshold on every basis as a field, a contradicting value is withheld, the name "threshold pump power" proves no operating power, the shorter guide. From the lead: a field for a pump power without a basis, `why` for the best of the paper. The text is `paperGuide.ts`: one part for the role, one for the subject; a role becomes an argument of `get_guide` when the checker has its tools. What the trial of 2027-01-01 showed decides each:

- **R1. What is entered.** A series is what was measured with one sample, output coupler, resonator, pump and way of operation. Each series the paper measured has one result, its point of the highest output power, or the best that the text gives; Q-switched and mode-locked operation also the shortest pulse of the paper (D13). (Left out by both readers: other couplers, a Q-switched regime.)
- **R2. `why`** marks the best of the whole paper in each way of operation (`results`), so that a chart of the best can be drawn; the others are "other". A mark is given only when the text settles it, each by itself.
- **R3. What belongs together.** One point. A value of the series (slope efficiency, threshold, wavelength, material) goes with it only where the paper shows that it holds there. M² at another stated point is a result of its own; of two axes the larger counts, and the axis is named with its place. A lasing threshold is not that of mode locking; one that belongs to no result is a result without a stated mode.
- **R4. Said by the paper** is what words, caption, table head or axis give for this value. "CW" needs such words; a continuous pump is none (`not-said`).
- **R5. Bases.** Pump power, threshold, slope and optical efficiency each have a field for incident, launched, absorbed, and for "basis not stated". More than one given: fill each. Nothing is computed from a pump power without a basis.
- **R6. Two places contradict each other:** "not reported", and both places stand in the reader's last message, until the checker has a way to keep an open point.

`threshold-power` was the only field of a threshold and now means "basis not stated". No user has old values: the trial begins with an empty store.

## Parts

- **In the plugin,** given by `get_guide` for a role and a dataset, in one version: the procedure of that role, and the rules of the subject (`laser`: which results count, three bases 入射, 耦合, 吸收, every output coupler and regime on its own, continuous wave only when it is written; others later), then the user's instructions of the dataset.
- **Tools** to be added: the picture of a page (released like its text, D24); the differences and the list for the checker; its decisions. The readers' tools stay.
- **One skill,** `zotero-paper-data`, for Claude Code and Codex from one source: when it is used, how to connect, how to split a batch, how to start readers and a checker with each of the two, what to report. No rule about papers in it. It is put into a user's Claude Code or Codex only when the user presses for it. Another client that the user has allowed works without it, with `get_guide` alone.
- **Not built:** a repository of rules of its own, a skill for each role, a service that starts models by itself.

## How a change proves itself

The papers of the trial with settled values are the test set: kept outside the repository, because the papers are not ours to publish; the repository holds the program that compares. Counted: values with a wrong experiment or basis, what was entered without being said, experiments and values left out, open questions, tokens. A change of the rules, or a new model, runs on some of them, old against new, and on a few papers that no rule was written from.

**First trial:** the same papers with two readers and a checker as above, and with two readers whose differences alone are checked. The papers with what both readers are known to have left out (a second basis, other output couplers, a second regime) are among them. Step 2 goes only if the cheaper way finds these too, and also on papers that were not in the trial; a few papers without a difference prove nothing.

## Order

After the choice of papers and kinds. First the rules and the three bases (built: R1 to R6), then the picture of a page, the tools of the checker, the skill, the trial.
