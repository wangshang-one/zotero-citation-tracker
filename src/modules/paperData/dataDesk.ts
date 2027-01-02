import {
  DEFAULT_RULE,
  extractOf,
  readBy,
  PaperInputError,
  PaperStoreStopped,
  type ActAnswer,
  type DatasetBody,
  type FieldBody,
  type Membership,
  type ObjectId,
  type PaperPath,
  type PaperPlace,
  type PaperLooks,
  type CollectionPath,
  type PaperStore,
  type PaperView,
  type SaveResult,
  doubtsOf,
} from "./contract";
import {
  askWithin,
  membersOf,
  proposalOf,
  twinsOf,
  type Ask,
} from "./deskProposal";
import {
  cardOf,
  changeOf,
  contentOf,
  hasEarlierPlace,
  keepsSomething,
  keyOf,
  newDraft,
  pictureOf,
  settleAnew,
  type Draft,
  type Picture,
  type Target,
  answersOf,
} from "./deskCard";
import type { DatasetRows } from "./paperModel";
import type { ZoteroPaper } from "./serviceContract";
import { copy, isPaperPath, same } from "./shapes";
import type {
  CardView,
  CreateDataDesk,
  DataDesk,
  DatasetView,
  DeskAnswer,
  DeskView,
  LookAt,
  ShownPaper,
} from "./viewContract";

type Holdings = Awaited<ReturnType<PaperStore["holdings"]>>;

/** What the store said at one moment. */
interface Seen {
  /** The store that said it. */
  store: PaperStore;
  fields: Record<ObjectId, FieldBody>;
  datasets: DeskView["datasets"];
  /** The dataset that was asked for; null: none, or it is not there. */
  asked: ObjectId | null;
  open: {
    object: ObjectId;
    body: DatasetBody;
    membership: Membership;
    rows: DatasetRows;
    toLookAt: PaperPath[];
    runs: DatasetView["runs"];
  } | null;
  /** Of the papers of the dataset, of the drafts and of the card. */
  views: Map<PaperPath, PaperView>;
  holdings: Holdings;
}

/** What Zotero says of a paper; "unknown" also for no answer within the limit. */
interface Look {
  answer: ZoteroPaper | "gone" | "unknown";
  /** Settles with the answer; null: it is there. */
  pending: Promise<void> | null;
}

export const createDataDesk: CreateDataDesk = (parts) => {
  const { part, library, text } = parts;
  const ask: Ask = askWithin(parts.limit ?? 20_000);
  const listeners = new Set<() => void>();
  const drafts = new Map<string, Draft>();
  const looks = new Map<PaperPath, Look>();
  const last = new Map<PaperPath, PaperPlace>();
  const previous = new Map<CollectionPath, readonly PaperPath[]>();
  const askLook: PaperLooks = (paths, collections, only) => {
    try {
      return library.look(paths, collections, only);
    } catch {
      return {
        places: new Map(paths.map((path) => [path, { kind: "unknown" }])),
        linked: new Map(collections.map((path) => [path, null])),
      };
    }
  };
  /** Only the window may keep the last answer when a library is unavailable. */
  const remembered: PaperLooks = (paths, collections) => {
    const asked = new Set(paths);
    for (const collection of collections)
      for (const paper of previous.get(collection) ?? []) asked.add(paper);
    for (const [path, place] of last)
      if (place.kind === "merged" && asked.has(place.into)) asked.add(path);
    const answer = askLook([...asked], collections);
    const linked = new Map(answer.linked);
    for (const collection of collections) {
      const papers = linked.get(collection);
      if (papers) previous.set(collection, papers);
      else linked.set(collection, previous.get(collection) ?? null);
    }
    const places = new Map<PaperPath, PaperPlace>();
    for (const [path, place] of answer.places) {
      if (place.kind === "here") last.delete(path);
      else if (place.kind !== "unknown") last.set(path, place);
      const known = last.get(path);
      if (known) places.set(path, known);
    }
    return { places, linked };
  };
  let watched: { store: PaperStore; end: () => void } | null = null;
  let seen: Seen | null = null;
  let openId: ObjectId | null = null;
  /** The name of the memberships for which Zotero was asked last. */
  let askedFor: string | null = null;
  let card: { picture: Picture; id: string } | null = null;
  /** Rises with each card that is opened, renewed or closed: a late one is not drawn. */
  let cardTurn = 0;
  /** Rises when the card is closed, also to open one; a renewal is the same opening. */
  let opening = 0;
  let cardWork: Promise<void> | null = null;
  let pictures = 0;
  /** Of all drafts together, so that no two of them ever have the same. */
  let revisions = 0;
  let refreshing: Promise<void> | null = null;
  let dirty = false;

  function tell(): void {
    for (const listener of [...listeners])
      try {
        listener();
      } catch {
        // The desk does not depend on who watches.
      }
  }

  /* ------------------------------------------------------ what is shown --- */

  /** The store of the present opening; null: none is there, or not yet. */
  function present(): PaperStore | null {
    const state = part.state();
    return state.state === "running" ? state.store : null;
  }

  /** Watches the store of the present opening, from the moment in which it is there. */
  function attach(): PaperStore | null {
    const store = present();
    if (store && store !== watched?.store) {
      watched?.end();
      watched = { store, end: store.watch(() => void refresh()) };
    }
    return store;
  }

  /** Reads anew what is shown. Calls that come together, or while it reads, share the end. */
  function refresh(): Promise<void> {
    dirty = true;
    return (refreshing ??= (async () => {
      await null;
      while (dirty) {
        dirty = false;
        const store = attach();
        try {
          if (store) await read(store);
        } catch {
          // The store was closed meanwhile; the part tells what comes after it.
        }
      }
      // In the same moment as the last look at `dirty`, so that no call falls between.
      refreshing = null;
      tell();
    })());
  }

  async function read(store: PaperStore): Promise<void> {
    const asked = openId;
    const [fields, bodies] = await Promise.all([
      store.fields(),
      store.datasets(),
    ]);
    const twins = [...looks.values()].flatMap(({ answer }) =>
      typeof answer === "string" ? [] : answer.sameDoi,
    );
    const extra = [
      ...[...drafts.values()].map(({ paper }) => paper),
      ...(card ? [card.picture.paper] : []),
    ];
    const raw = await Promise.all(
      bodies.map(({ object }) => store.membership(object)),
    );
    const answerNow = remembered(
      [
        ...raw.flatMap(({ papers, out }) => [
          ...papers.map((one) => one.paper),
          ...out.papers,
        ]),
        ...extra,
        ...twins,
      ],
      [...new Set(bodies.flatMap(({ body }) => body.collections ?? []))],
    );
    const datasets = await Promise.all(
      bodies.map(async ({ object, body }) => {
        const [papers, rows, toLookAt] = await Promise.all([
          store.papersOf(object, answerNow),
          store.rows(object, answerNow),
          store.toLookAt(object, answerNow),
        ]);
        return {
          shown: {
            object,
            body,
            papers: papers.length,
            results: rows.rows.length,
            toLookAt: toLookAt.length,
          },
          rows,
          toLookAt,
        };
      }),
    );
    const found = datasets.find(({ shown }) => shown.object === asked);
    const [membership, runs] = found
      ? await Promise.all([
          store.membership(asked!, answerNow),
          store.runs(asked!, answerNow),
        ])
      : [null, null];
    const inside = membership?.papers.map(({ paper }) => paper) ?? [];
    const papers = new Set([...inside, ...extra]);
    const [views, holdings] = await Promise.all([
      Promise.all([...papers].map((paper) => store.paper(paper, answerNow))),
      store.holdings([...new Set([...papers, ...twins])], answerNow),
    ]);
    // Overtaken: something has changed while it was read.
    if (dirty) return;
    seen = {
      store,
      fields,
      datasets: datasets.map(({ shown }) => shown),
      asked,
      open: found
        ? {
            object: found.shown.object,
            body: found.shown.body,
            membership: membership!,
            rows: found.rows,
            toLookAt: found.toLookAt,
            runs: runs!,
          }
        : null,
      views: new Map(views.map((view) => [view.paper, view])),
      holdings,
    };
    const again = !!membership && membership.state !== askedFor;
    askedFor = membership?.state ?? null;
    for (const paper of [...inside, ...(membership?.out.papers ?? [])])
      if (again || !looks.has(paper)) lookUp(paper);
    for (const { paper } of drafts.values())
      if (!looks.has(paper)) lookUp(paper);
  }

  /** Asks Zotero for a paper; an answer that a later question has overtaken is thrown away. */
  function lookUp(paper: PaperPath): Promise<void> {
    const look: Look = {
      // What was known stays until the new answer is there.
      answer: looks.get(paper)?.answer ?? "unknown",
      pending: null,
    };
    looks.set(paper, look);
    look.pending = (async () => {
      const said = await ask(() => library.paper(paper));
      look.pending = null;
      if (looks.get(paper) !== look) return;
      look.answer = said?.answer ?? "unknown";
      // Whether the others with its DOI hold data, the store has to say.
      if (said?.answer?.sameDoi.length) await refresh();
      else tell();
    })();
    return look.pending;
  }

  function shownPaper(
    paper: PaperPath,
    always: boolean,
    shown: string,
    { rows, toLookAt, body }: NonNullable<Seen["open"]>,
    { views, holdings }: Seen,
  ): ShownPaper {
    const view = views.get(paper)!;
    const answer = looks.get(paper)?.answer ?? "unknown";
    const known = typeof answer === "string" ? null : answer;
    const hasData = holdings[paper] === "data";
    const twins = known && twinsOf(known, holdings, hasData);
    return {
      paper,
      shown,
      kind: known?.kind ?? null,
      read: !known
        ? "unknown"
        : always
          ? "always"
          : readBy(
                body.reads ?? DEFAULT_RULE,
                { kind: known.kind, doi: known.snapshot.doi },
                always,
              )
            ? "read"
            : "left-out",
      snapshot: known?.snapshot ?? view.snapshot,
      library: known ? "there" : (answer as "gone" | "unknown"),
      state: rows.rows.some((row) => row.paper === paper)
        ? "results"
        : view.nothing
          ? "nothing"
          : holdings[paper] === "untouched"
            ? "to-read"
            : "none-left",
      toLookAt: toLookAt.includes(paper),
      pdfs: known?.pdfs.length ?? 0,
      locked: view.locked.length > 0,
      twins: twins && {
        papers: twins.papers,
        duplicate: twins.duplicateOf.length > 0,
      },
    };
  }

  function lookAt(
    paper: PaperPath,
    { rows }: NonNullable<Seen["open"]>,
    { views }: Seen,
  ): LookAt {
    const { state, waiting, nothing, conflicts, locked } = views.get(paper)!;
    return {
      paper,
      state,
      ...(rows.merged?.includes(paper) && { merged: true as const }),
      doubtful: rows.rows.filter(
        (row) => row.paper === paper && row.state === "doubtful",
      ),
      waiting,
      nothing: nothing?.doubts.length ? nothing : null,
      conflicts: conflicts.filter(({ object }) =>
        rows.conflicts.includes(object),
      ),
      locked,
    };
  }

  function datasetView(all: Seen): DatasetView | null {
    const { open } = all;
    if (!open || open.object !== openId) return null;
    const { object, body, membership, rows, toLookAt, runs } = open;
    return {
      object,
      membership: membership.state,
      collections: body.collections ?? [],
      reads: body.reads ?? DEFAULT_RULE,
      extract: extractOf(body),
      body,
      rows: rows.rows.map((row) => ({ row, draft: drafts.has(keyOf(row)) })),
      papers: membership.papers.map(({ paper, always, shown, by }) => ({
        ...shownPaper(paper, always, shown, open, all),
        by,
      })),
      toLookAt: toLookAt.map((paper) => lookAt(paper, open, all)),
      out: {
        papers: membership.out.papers.map((paper) => ({
          paper,
          snapshot: snapshotOf(paper),
        })),
        points: membership.out.points,
      },
      runs,
    };
  }

  function snapshotOf(paper: PaperPath) {
    const answer = looks.get(paper)?.answer ?? "unknown";
    return typeof answer === "string"
      ? (seen?.views.get(paper)?.snapshot ?? null)
      : answer.snapshot;
  }

  function shownDraft(draft: Draft): DeskView["drafts"][number] {
    const { paper, object, name, last } = draft;
    const row = seen?.views
      .get(paper)
      ?.rows.find((one) => one.object === object);
    return {
      paper,
      object,
      snapshot: snapshotOf(paper),
      name: name ?? row?.point.name ?? last.name,
      gone: object !== null && !!seen?.views.has(paper) && !row,
    };
  }

  function shownCard(): CardView | null {
    if (!card) return null;
    const { picture, id } = card;
    const now = seen?.views.get(picture.paper);
    return cardOf(
      picture,
      drafts.get(keyOf(picture)),
      seen?.fields ?? {},
      id,
      !!now && now.state !== picture.state,
    );
  }

  function shownPart(): DeskView["part"] {
    const state = part.state();
    if (state.state !== "running") return state;
    const { store, notices, service } = state;
    return { state: "running", notices, failed: store.failed(), service };
  }

  /* ----------------------------------------------------------- the card --- */

  // The dataset can show an equal result hidden in the paper's own view.
  async function cardView(
    store: PaperStore,
    { paper, object }: Target,
    answer?: PaperView,
  ) {
    if (answer && (!object || answer.rows.some((row) => row.object === object)))
      return answer;
    const answerNow = remembered([paper], seen?.open?.body.collections ?? []);
    if (
      !object ||
      !openId ||
      ![...answerNow.places.values()].some(
        (place) => place.kind === "merged" && place.into === paper,
      )
    )
      return answer ?? store.paper(paper, answerNow);
    const [view, rows] = await Promise.all([
      store.paper(paper, answerNow),
      store.rows(openId, answerNow),
    ]);
    const row = rows.rows.find(
      (one) => one.paper === paper && one.object === object,
    );
    if (row && !view.rows.some((one) => one.object === object))
      view.rows.push(row);
    return view;
  }
  /** Draws the present state of a target; what is typed for it stays beside it. */
  function draw(target: Target, view: PaperView): void {
    const draft = drafts.get(keyOf(target));
    const before =
      card && keyOf(card.picture) === keyOf(target) ? card.picture : undefined;
    const picture = pictureOf(
      view,
      target,
      seen?.open?.object === openId ? (seen?.open?.body.fields ?? []) : [],
      before ?? draft?.last,
    );
    if (draft) {
      draft.last = { name: picture.name, why: picture.why };
      alter(draft, () => settleAnew(draft, picture));
    }
    const mine = { picture, id: nextId() };
    card = mine;
    cardTurn++;
    seen?.views.set(view.paper, view);
    if (!picture.snapshot)
      inCard(async () => {
        const said = await ask(() => library.paper(target.paper));
        if (card?.picture !== picture || !said?.answer) return;
        picture.snapshot = copy(said.answer.snapshot);
        card.id = nextId();
        tell();
      });
    tell();
  }
  const nextId = () => String(++pictures);

  /** `settled` waits for the work of the present card alone. */
  function inCard(work: () => Promise<void>): Promise<void> {
    const mine: Promise<void> = work()
      .catch(() => {})
      .finally(() => {
        if (cardWork === mine) cardWork = null;
      });
    return (cardWork = mine);
  }

  function closeCard(): void {
    card = null;
    opening++;
    cardTurn++;
    cardWork = null;
  }

  const isOpen = (target: Target) =>
    !!card && keyOf(card.picture) === keyOf(target);

  /** The one place where a draft changes: what it holds after it has a revision of its own. */
  function alter(draft: Draft, change: () => void): void {
    const before = contentOf(draft);
    change();
    const kept = keepsSomething(draft);
    if (!same(before, contentOf(draft))) draft.revision = ++revisions;
    if (kept) drafts.set(keyOf(draft), draft);
    else drafts.delete(keyOf(draft));
  }

  /** Changes the draft of a card, and the card if it is still the open one. */
  function draftOf(drawn: CardView, change: (draft: Draft) => void): void {
    if (drawn.locked || drawn.gone) return;
    const draft = drafts.get(keyOf(drawn)) ?? newDraft(drawn);
    alter(draft, () => {
      change(draft);
      if (card && isOpen(drawn)) settleAnew(draft, card.picture);
    });
    if (card && isOpen(drawn)) card.id = nextId();
    tell();
  }

  /* ----------------------------------------------------------- the acts --- */

  /**
   * The store, if an act can begin: none has failed, and what `shown` gives comes from this
   * opening. Until then the user presses on what an earlier one held.
   */
  function ready(): PaperStore | null {
    const store = attach();
    return store && seen?.store === store && !store.failed() ? store : null;
  }

  /** One act on the store; every way in which it can end has an answer. */
  async function act<T extends DeskAnswer>(
    work: (store: PaperStore) => Promise<T>,
  ): Promise<T | DeskAnswer> {
    const store = ready();
    if (!store) return { kind: "not-now" };
    try {
      const answer = await work(store);
      if (answer.kind === "changed") await refresh();
      return answer;
    } catch (error) {
      if (error instanceof PaperInputError) return { kind: "refused" };
      // One that waited behind the act that failed was never begun.
      return error instanceof PaperStoreStopped && error.begun
        ? { kind: "failed", reason: error.reason }
        : { kind: "not-now" };
    }
  }

  /**
   * An act on the result of a card, with the state that the card shows. Its answer is drawn
   * only on the card as it was open when the act was pressed, and only from the store that is
   * still the present one; `saved` is told whether that is so.
   */
  function onCard(
    drawn: CardView,
    work: (store: PaperStore) => Promise<ActAnswer>,
    saved: (here: boolean) => void = () => {},
  ): Promise<DeskAnswer> {
    const pressed = isOpen(drawn) ? opening : null;
    return act(async (store) => {
      const here = () => opening === pressed && present() === store;
      const { kind, view } = await work(store);
      try {
        if (kind === "saved") saved(here());
        if (here()) {
          const next = await cardView(store, drawn, view);
          if (here()) draw(drawn, next);
        } else tell();
      } catch {
        // The store has answered; an error in drawing it changes nothing of that.
      }
      return { kind };
    });
  }

  const answered = (kind: "not-now" | "refused" | "not-ready" | "draft") =>
    Promise.resolve({ kind });

  /** Checking and removing are about a result without a draft (decision 4). */
  function onWhole(
    given: CardView,
    work: (store: PaperStore, drawn: Target & CardView) => Promise<ActAnswer>,
    saved?: (here: boolean) => void,
  ): Promise<DeskAnswer> {
    const drawn = copy(given);
    if (!ready()) return answered("not-now");
    if (drawn.locked || drawn.gone || drawn.object === null)
      return answered("refused");
    if (drawn.draft || drafts.has(keyOf(drawn))) return answered("draft");
    return onCard(drawn, (store) => work(store, drawn), saved);
  }

  /** What is settled under "To look at", with the state that was drawn there. */
  function onSeen(
    drawn: LookAt,
    object: ObjectId,
    change: Pick<SaveResult, "snapshot" | "point" | "chosen"> | undefined,
  ): Promise<DeskAnswer> {
    if (!ready()) return answered("not-now");
    if (!change || drawn.locked.includes(object)) return answered("refused");
    return act(async (store) => {
      const { paper, state } = drawn;
      const { kind } = await store.saveResult(
        {
          paper,
          state,
          object,
          ...change,
          dataset: openId ?? undefined,
        },
        askLook,
      );
      return { kind };
    });
  }

  function changeMember(
    seen: DatasetView,
    of: string,
    state: "out" | "undecided",
  ) {
    return act(async (store) => {
      const paper =
        state === "undecided"
          ? seen.out.points.find((row) => row.object === of)?.paper
          : isPaperPath(of)
            ? of
            : seen.rows.find(({ row }) => row.object === of)?.row.paper;
      const member = seen.papers.find((one) => one.paper === paper);
      if (!member) return { kind: "refused" as const };
      return {
        kind: await store.setMembers(
          seen.object,
          [{ of, shown: member.shown, body: { state } }],
          seen.membership,
          undefined,
          askLook,
        ),
      };
    });
  }

  let stopLibrary: (() => void) | undefined;
  let batch: ReturnType<typeof setTimeout> | undefined;
  function watchLibrary() {
    if (!present()) {
      stopLibrary?.();
      stopLibrary = undefined;
      clearTimeout(batch);
      batch = undefined;
    } else if (!stopLibrary && parts.watch) {
      stopLibrary = parts.watch(() => {
        if (batch !== undefined || !openId) return;
        batch = setTimeout(() => {
          batch = undefined;
          askedFor = null;
          void refresh();
        }, 250);
      });
    }
  }
  watchLibrary();
  part.watch(() => {
    watchLibrary();
    attach();
    tell();
    void refresh();
  });
  attach();
  void refresh();

  const desk: DataDesk = {
    shown() {
      const shown = shownPart();
      const off = shown.state === "off";
      const all = off ? null : seen;
      return copy({
        part: shown,
        datasets: all?.datasets ?? [],
        fields: all?.fields ?? {},
        drafts: [...drafts.values()].map(shownDraft),
        open: all && datasetView(all),
        card: off ? null : shownCard(),
        loading:
          (shown.state === "running" || shown.state === "starting") &&
          (!seen || seen.asked !== openId),
      });
    },
    watch(listener) {
      const own = () => listener();
      listeners.add(own);
      return () => void listeners.delete(own);
    },
    async settled() {
      for (;;) {
        const pending = [
          refreshing,
          cardWork,
          ...[...looks.values()].map((look) => look.pending),
        ].filter((one) => one !== null);
        if (!pending.length) return;
        await Promise.all(pending);
      }
    },

    saveDataset: (object, body) => {
      const given = copy(body);
      return act(async (store) => ({
        kind: "saved" as const,
        object: await store.saveDataset(object, given, true),
      }));
    },
    openDataset(object) {
      openId = object;
      closeCard();
      // Zotero is asked anew for what is opened.
      looks.clear();
      askedFor = null;
      tell();
      void refresh();
    },
    openCard(target) {
      closeCard();
      const store = attach();
      if (target && store) {
        const { paper, object } = target;
        const turn = cardTurn;
        void inCard(async () => {
          const view = await cardView(store, { paper, object });
          if (turn !== cardTurn || present() !== store) return;
          const shown =
            object === null ||
            view.rows.some((row) => row.object === object) ||
            drafts.has(keyOf({ paper, object }));
          if (shown) draw({ paper, object }, view);
        });
      }
      tell();
    },

    type(given, field, typed) {
      const drawn = copy(given);
      if (typed && !Object.hasOwn(seen?.fields ?? {}, field)) return;
      draftOf(drawn, (draft) => {
        draft.settled.delete(field);
        if (!typed) draft.fields.delete(field);
        else
          draft.fields.set(
            field,
            "text" in typed
              ? { kind: "text", text: typed.text }
              : { kind: "not-reported" },
          );
      });
    },
    typeName(given, name) {
      const drawn = copy(given);
      draftOf(drawn, (draft) => {
        // The name that stands there is taken back by typing it.
        draft.name = name === drawn.name ? null : name;
      });
    },
    settlePlace(given, field, settled) {
      const drawn = copy(given);
      const shown = drawn.fields.find((one) => one.field === field);
      const now = drafts.get(keyOf(drawn));
      if (!settled) {
        if (now?.settled.has(field))
          draftOf(drawn, (draft) => void draft.settled.delete(field));
        return;
      }
      // Only for what the card shows: something else can have been typed since.
      if (
        !shown ||
        !hasEarlierPlace(shown) ||
        !same(textOf(shown.draft), textOf(now?.fields.get(field) ?? null))
      )
        return;
      draftOf(drawn, (draft) => {
        const { value, place } = shown;
        draft.settled.set(field, { said: settled, value, place });
      });
    },
    takeFields(given, entry, fields) {
      const drawn = copy(given);
      const body = drawn.waiting.find((one) => one.entry === entry)?.body;
      const uses = drafts.get(keyOf(drawn))?.uses ?? null;
      if (
        !body?.point ||
        !fields.length ||
        drawn.object === null ||
        drawn.locked ||
        drawn.gone ||
        (uses !== null && uses !== entry) ||
        !fields.every((field) => Object.hasOwn(body.point!.values, field))
      )
        return false;
      const { point, doubts } = body;
      draftOf(drawn, (draft) => {
        draft.uses = entry;
        for (const field of fields) {
          draft.settled.delete(field);
          draft.fields.set(field, {
            kind: "taken",
            held: point.values[field],
            doubts: doubts.filter((doubt) => doubt.field === field),
          });
        }
      });
      return true;
    },
    takeAnswer(given, field, answer) {
      const drawn = copy(given);
      const shown = drawn.fields.find((one) => one.field === field);
      const held = answersOf(shown?.value ?? null)[answer];
      if (!shown || !held || drawn.locked || drawn.gone) return false;
      draftOf(drawn, (draft) => {
        draft.settled.delete(field);
        draft.fields.set(field, {
          kind: "answer",
          held,
          doubts: doubtsOf(shown.doubts, answer),
        });
      });
      return true;
    },
    giveUp(given) {
      drafts.delete(keyOf(given));
      if (card && isOpen(given)) {
        if (card.picture.gone) closeCard();
        else card.id = nextId();
      }
      tell();
    },
    async renew(given) {
      const target = { paper: given.paper, object: given.object };
      const store = attach();
      if (!store || !isOpen(target)) return;
      const turn = ++cardTurn;
      await inCard(async () => {
        const view = await cardView(store, target);
        if (turn === cardTurn && isOpen(target) && present() === store)
          draw(target, view);
      });
    },

    save(given) {
      const drawn = copy(given);
      if (!ready()) return answered("not-now");
      if (drawn.locked || drawn.gone) return answered("refused");
      const { fields } = seen!;
      // A draft can be older than this opening, whose store may not have its field.
      if (
        drawn.fields.some(
          ({ field, draft }) => draft && !Object.hasOwn(fields, field),
        )
      )
        return answered("not-ready");
      const change = changeOf(drawn);
      if (typeof change === "string") return answered(change);
      return onCard(
        drawn,
        (store) =>
          store.saveResult(
            { ...change, dataset: openId ?? undefined },
            askLook,
          ),
        () => {
          // What was typed since the card was drawn has another revision, and stays.
          if (drafts.get(keyOf(drawn))?.revision !== drawn.revision) return;
          drafts.delete(keyOf(drawn));
          // Also a card on which the answer is not drawn shows the draft no longer.
          if (card && isOpen(drawn)) card.id = nextId();
        },
      );
    },
    check: (given) =>
      onWhole(given, (store, { paper, state, object }) =>
        store.check(
          { paper, state, object: object!, dataset: openId ?? undefined },
          askLook,
        ),
      ),
    remove: (given) =>
      onWhole(
        given,
        (store, { paper, state, object, snapshot }) =>
          store.saveResult(
            {
              paper,
              state,
              object,
              snapshot: snapshot!,
              point: "removed",
              dataset: openId ?? undefined,
            },
            askLook,
          ),
        (here) => {
          if (here && !drafts.has(keyOf(given))) closeCard();
        },
      ),

    take(given, entry) {
      const drawn = copy(given);
      const reading = drawn.waiting.find((one) => one.entry === entry);
      const { snapshot, point } = reading?.body ?? {};
      return onSeen(
        drawn,
        reading?.object ?? "",
        snapshot && point ? { snapshot, point } : undefined,
      );
    },
    dismiss(readings) {
      const given = [...readings];
      return act(async (store) => {
        await store.dismiss(given);
        return { kind: "saved" as const };
      });
    },
    settleConflict(given, object, chosen) {
      const drawn = copy(given);
      const results =
        drawn.conflicts.find((one) => one.object === object)?.results ?? [];
      const result =
        chosen === "removed"
          ? results[0]
          : results.find(({ entry }) => entry === chosen);
      return onSeen(
        drawn,
        object,
        result && {
          snapshot: result.snapshot,
          point: chosen === "removed" ? chosen : result.point,
          ...(chosen !== "removed" && { chosen }),
        },
      );
    },

    takeOut: (seen, of) => changeMember(seen, of, "out"),
    async putBack(seen, of) {
      if (!isPaperPath(of)) return changeMember(seen, of, "undecided");
      // In by itself again, as the item is in Zotero now, whatever its type and PDFs are.
      const proposal = await desk.propose(seen, { papers: [of] });
      if (proposal === "changed") return { kind: "changed" };
      const paper = proposal?.papers[0];
      if (!paper?.snapshot) return { kind: "refused" };
      return desk.add({
        ...proposal!,
        papers: [{ ...paper, ticked: true, own: true }],
      });
    },
    async propose(seen, source) {
      const store = attach();
      if (!store) return null;
      try {
        const result = await proposalOf(
          parts,
          store,
          seen,
          copy(source),
          ask,
          remembered,
        );
        if (result === "changed") await refresh();
        return result;
      } catch {
        return null;
      }
    },
    setAsks({ object, membership }, asks) {
      const choices = copy(asks);
      return act(async (store) => ({
        kind: await store.setMembers(object, [], membership, choices, askLook),
      }));
    },
    always({ object, membership, papers }, paper, on) {
      return act(async (store) => {
        const member = papers.find((one) => one.paper === paper);
        if (!member) return { kind: "refused" as const };
        return {
          kind: await store.setMembers(
            object,
            [
              {
                of: paper,
                shown: member.shown,
                body: {
                  state: "in",
                  ...(on && { always: true }),
                },
              },
            ],
            membership,
            undefined,
            askLook,
          ),
        };
      });
    },
    add(given) {
      const proposal = copy(given);
      return act(async (store) => {
        const { dataset, membership: drawn } = proposal;
        const current = await store.membership(
          dataset,
          { places: last, linked: previous },
          proposal.collections,
        );
        if (current.state !== drawn) return { kind: "changed" as const };
        const members = membersOf(proposal, current.papers);
        if (typeof members === "string") return { kind: members };
        return {
          kind: await store.setMembers(
            dataset,
            members,
            drawn,
            {
              ...(proposal.collections && {
                collections: proposal.collections,
              }),
              ...(proposal.reads && { reads: proposal.reads }),
              ...(proposal.extract && { extract: proposal.extract }),
            },
            askLook,
          ),
        };
      });
    },

    async openPlace(paper, { pdf, page }) {
      const md5 = () => ask(() => text.md5(paper, pdf.key));
      const before = await md5();
      if (!before) return "unknown";
      if (before.answer === null) return "missing";
      const other = before.answer !== pdf.md5;
      const opened = await ask(() =>
        parts.openPdf(paper, pdf.key, other ? null : page),
      );
      if (!opened) return "unknown";
      if (other) return "other-file";
      const after = await md5();
      return !after || after.answer === null
        ? "unknown"
        : after.answer === pdf.md5
          ? "opened"
          : "other-file";
    },
    async reopen() {
      await part.reopen().catch(() => {});
      await refresh();
    },
  };
  return desk;
};

/** What was typed or taken, without how it is understood. */
const textOf = (draft: { kind: string; text?: string } | null) =>
  draft && draft.kind === "text"
    ? { kind: "text", text: draft.text }
    : draft && { ...draft };
