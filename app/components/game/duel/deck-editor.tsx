import { useState } from "react";
import { useDuelUI } from "./presentation";
import type { Deck, Table, Trick } from "../../../game/duel/cards";
import { groupOf, pool, replaceCard, ROUNDS, sameCards, SLOTS, type Build, type Tier } from "../../../game/duel/builds";
import { comboFor, inBuild } from "../../../game/duel/combos";
import { featuredCombo, initialIdea } from "../../../game/duel/starter-ideas";
import { openingOptions, previewSlot } from "../../../game/duel/opening";
import { roundExperience } from "../../../game/element-progression";
import { collectionId } from "../../../game/duel/catalog";
import { Sample } from "./ink";
import type { Presets } from "../../../game/duel/presets";
import type { Trial } from "./ComboTrial";
import { useBuildMotion } from "./use-build-motion";
import { BuildIdeas, openingLabel } from "./BuildIdeas";

type Rows = Partial<Record<0 | 1, readonly Trick[]>>;

type Props = {
  deck: Deck;
  chill?: Table["chill"];
  initial: Presets;
  owned?: readonly Trick[];
  focus?: Trick;
  saving?: boolean;
  changed?: () => void;
  practice?: (trial: Trial) => void;
  ideas?: { open: boolean; show: (open: boolean) => void };
  exit?: { cancel: () => void; discard: () => void };
  save: (next: Presets) => void;
};

export function DeckEditor({ deck, chill, initial, save, owned, focus, saving, changed, exit, practice, ideas }: Props) {
  const { en, name, info, group, deckName } = useDuelUI();
  const [index, setIndex] = useState(initial.index);
  const [edits, setEdits] = useState<Partial<Record<0 | 1, Rows>>>({});
  const firstTier = focus && pool(deck, 2).includes(focus) ? 2 : 1;
  const [tier, setTier] = useState<Tier>(firstTier);
  const [slot, setSlot] = useState(() => previewSlot(deck, initial.choices[index], firstTier, focus));
  const [inspected, preview] = useState<Trick | null>(focus ?? null);
  const [idea, pick] = useState(0);
  const page = exit ? "exit" : ideas?.open ? "ideas-" + idea : index + "-" + tier;
  const { tray, capture } = useBuildMotion(page, edits);
  function choice(i: 0 | 1): Build {
    const saved = initial.choices[i];
    return [edits[i]?.[0] ?? saved[0], edits[i]?.[1] ?? saved[1]];
  }
  const choices: Presets["choices"] = [choice(0), choice(1)];
  const build = choices[index];
  const picked = build[tier - 1];
  const chosen = picked[slot];
  const candidate = inspected && !picked.includes(inspected) ? inspected : null;
  const other = pool(deck, tier).filter((card) => !picked.includes(card));
  const card = candidate ?? chosen;
  const shared = deck !== "basic" && ROUNDS.basic[tier - 1].cards.includes(card);
  const replacement = candidate && (!owned || owned.includes(candidate)) ? replaceCard(deck, build, tier, chosen, candidate) : null;
  const draft = replacement ?? build;
  const combo = inspected ? comboFor(deck, inspected, draft) : featuredCombo(deck, draft);
  const ready = combo && inBuild(combo, draft);
  const cards = draft.flat();
  const identical = sameCards(choices[0], choices[1]);
  const before = openingOptions(deck, build, tier);
  const opening = replacement ? openingOptions(deck, draft, tier) : before;
  const win = roundExperience(cards, "win");
  const loss = roundExperience(cards, "loss");
  function xp(group: Deck) {
    const id = collectionId(group);
    return deckName(group) + " +" + (win[id] ?? 0) + " / +" + (loss[id] ?? 0);
  }
  const commit = () => save({ index, choices });

  function switchPage(next: Presets["index"], level: Tier) {
    if (next !== index) changed?.();
    setIndex(next);
    setTier(level);
    const item = level === firstTier ? focus : undefined;
    setSlot(previewSlot(deck, choices[next], level, item));
    preview(item ?? null);
  }

  function replace() {
    if (!replacement) return;
    capture();
    changed?.();
    setEdits({ ...edits, [index]: { ...edits[index], [tier - 1]: replacement[tier - 1] } });
    preview(candidate);
  }

  function row(items: readonly Trick[], selected: boolean) {
    const title = selected ? en ? "In deck" : "В колоде" : en ? "Available" : "На замену";
    return <div className={"lab-tray" + (selected ? " chosen" : "")} role="group" aria-label={title}>
      {items.map((item, i) => <button key={item} className="lab-pack" data-trick={item} data-locked={owned && !owned.includes(item) || undefined} aria-label={name(item)}
        aria-pressed={selected ? i === slot : item === candidate}
        onClick={() => {
          if (selected) setSlot(i);
          preview(selected ? candidate ?? item : item === candidate ? null : item);
        }}>
        <Sample card={item} />
        <strong>{name(item)}</strong>
      </button>)}
    </div>;
  }

  if (exit) return <div className="lab-editor">
    <p>{en ? "Save changes to your builds?" : "Сохранить изменения в сборках?"}</p>
    <button className="primary-button" disabled={saving} onClick={commit}>{en ? "Save" : "Сохранить"}</button>
    <button className="secondary-button" onClick={exit.cancel}>{en ? "Keep editing" : "Продолжить сборку"}</button>
    <button className="lab-quiet" onClick={exit.discard}>{en ? "Discard changes" : "Закрыть без сохранения"}</button>
  </div>;

  function locate(item: Trick, source = build) {
    const level = groupOf(deck, item);
    if (level === null) return;
    const at = source[level - 1].indexOf(item);
    if (level !== tier || at !== -1) setSlot(Math.max(0, at));
    setTier(level);
    preview(item);
  }

  if (ideas?.open && practice && owned) return <BuildIdeas deck={deck} build={build} index={index} practice={practice}
    picked={idea} pick={pick} tray={tray}
    saving={saving} owned={owned} apply={(next, highlight) => {
      changed?.();
      setEdits({ ...edits, [index]: { 0: next[0], 1: next[1] } });
      locate(highlight, next);
      ideas.show(false);
    }} />;

  return <div className="lab-editor">
    <div className="lab-tabs" role="group" aria-label={en ? "Build" : "Сборка"}>
      {([0, 1] as const).map((i) => <button key={i} aria-pressed={i === index}
        onClick={() => switchPage(i, tier)}>{en ? "Build" : "Сборка"} {i + 1}{i === 1 && identical && (en ? " · copy" : " · копия")}</button>)}
    </div>
    <div className="lab-choices" role="group" aria-label={en ? "Card tier" : "Уровень карт"}>
      <div>{([1, 2] as const).map((n) => <button key={n} aria-pressed={n === tier}
        onClick={() => switchPage(index, n)}>{n === 1 ? "I" : "II"} · {group(deck, n)}</button>)}</div>
    </div>
    {combo && <div className="lab-pair" role="group" aria-label={en ? "Try this combo" : "Связка из тренировки"}>
      {(ready || !practice) && <b>{ready ? en ? "Combo" : "Связка" : en ? "Example" : "Пример"}</b>}
      {combo.solution.map(({ card: item }) => item === "place" ? <span key={item}>{en ? "Capture" : "Захват"}</span> : <button key={item}
        onClick={() => locate(item)} data-missing={!cards.includes(item) || undefined}
        aria-label={(en ? "Find " : "Найти ") + name(item)}>{name(item)}</button>)}
      {practice && <button className="lab-try" onClick={() => practice({ deck, build: draft, combo })}>
        {ready ? en ? "Try" : "Сыграть" : en ? "Try example" : "Сыграть пример"}
      </button>}
    </div>}
    <div ref={tray} key={page} className="lab-page">
      {practice ? openingLabel(en, before.playable, opening)
        : <div className="lab-label">{en ? "In deck" : "В колоде"} · {picked.length} / {SLOTS}</div>}
      {row(picked, true)}
      <div className="lab-label">{en ? "Available" : "Взять на замену"}
        {ideas && owned && practice && <button className="lab-ideas" onClick={() => {
          pick(initialIdea(deck, build, owned));
          ideas.show(true);
        }}>{en ? "Build ideas" : "Идеи сборок"}</button>}
      </div>
      {row(other, false)}
    </div>
    <div className="lab-card-text" aria-live="polite">
      <strong>{name(card)}{shared && (en ? " · Base" : " · Основа")}</strong> {info(card, true, chill)}
    </div>
    {candidate && owned && !owned.includes(candidate) ? <small>{en ? "Unlock in the collection path or the store." : "Откройте в пути коллекции или в магазине."}</small>
      : candidate ? <button className="primary-button" onClick={replace}>{en ? "Replace " + name(chosen) : "Заменить «" + name(chosen) + "»"}</button>
      : <button className="primary-button" disabled={saving} onClick={commit}>{en ? "Save build" : "Сохранить сборку"}</button>}
    <small>{en ? "Round XP · win / loss" : "Опыт за раунд · победа / поражение"}<br />
      {xp("basic")}{deck !== "basic" && " · " + xp(deck)}
    </small>
  </div>;
}
