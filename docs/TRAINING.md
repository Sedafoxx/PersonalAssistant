# Training — Stand, Schätzung, Ziel (2026-12-26)

Sein Ziel, wörtlich: *„ich will mit der KI meinen trainingsplan gestalten, ziele definieren und tracken und so"*.
Diese Seite hält fest, was über seinen Körper und seine Kraft **belegbar** ist, was **Schätzung** ist, und wie Nova
damit weiterarbeiten soll. Sie ist für den nächsten Agenten (und für ihn) geschrieben, nicht für den Prompt —
Nova liest sie **nicht** von selbst, ihre Zahlen leben in `memory_facts`, Topic `Sport`.

## 1. Was er gesagt hat (Fakten, 2026-12-26)

| Ding | Wert | Quelle |
|---|---|---|
| Körpergewicht | **63 kg** | seine Nachricht, 2026-12-26 |
| Chest Press (Maschine) | **50 kg × 9 Wdh × 3 Sätze** | seine Nachricht, 2026-12-26 |
| Trainingsfrequenz | **3×/Woche** (Ziel existiert bereits) | Ziel „Muskeln aufbauen", `habit_period='week'`, `habit_target=3` |
| Seine Geräte | **Brustpresse, Schulterpresse, Kabelturm, Reverse Fly** | `scripts/evals/cases.ts` (Fall `gym-plan-from-memory`) — *nicht* Bankdrücken/Incline/Seitheben |
| Sport-Memory | Topic `Sport`, Keys u. a. `chest_press`, `shoulder_press` | `src/lib/memory-topics.ts:50`, `scripts/evals/cases.ts` |

**Aus 50 kg × 9 folgt** (Standardformeln, beide geben dasselbe):
- Brzycki: `50 × 36 / (37 − 9)` = **64,3 kg**
- Epley: `50 × (1 + 9/30)` = **65,0 kg**

→ geschätztes 1RM **≈ 64–65 kg**, also **≈ 1,02 × Körpergewicht**. Kraftstandards für Männer (Größenordnung):
untrainiert 0,6–0,75×, solide angekommen 0,75–0,9×, Intermediate ~1,1–1,2×. Er sitzt **zwischen Novize und
Intermediate** — das ist der Punkt, an dem ein Jahr Training viel bewegt. Achtung: **Maschine ≠ Langhantel**; die
Zahlen sind nicht 1:1 mit Bankdrücken vergleichbar, und manche Stacks zeigen pro Seite.

## 2. Woher die Muskelmasse-Schätzung kommt (Bildanalyse, nicht Messung)

Außerhalb dieses Repos, in `c:/Users/dchy/Documents/VSCode/ImageGen/`:

- `scripts/edit_photo.py` — `/images/edits` auf einem Foto (`gpt-image-2`, `quality=medium`, 1024×1536)
- `scripts/style_variants.py` — die Varianten A–O (Frisur, Tattoo, Fit), Prompts als `VARIANTS`-Dict
- `out/style_I.png` — **sein Favorit**: Kupfer-Crew-Cut, Smokey Eyes, Blattband + Fuchs am rechten Unterarm,
  Onyx-Stecker + Helix-Ring, schwarze Cargo + Muster-Gürtel. `out/style_J.png`/`style_O.png` = Baggy-Black-Fits.
- `out/style_I_shirt.png` — dasselbe Bild mit schwarzem T-Shirt

**Die Schätzung:** Der Unterschied Original → `style_I.png` (breitere Schultern/Trapez, vollere Brust, flacherer
Bauch, leicht mehr Armumfang) entspricht bei 63 kg Ausgangsgewicht etwa **+4 bis +6 kg Magermasse**, realistisch
**+4 kg Muskelmasse** plus ~1 kg Glykogen/Wasser. Das ist die Lehrbuchkurve für **9–18 Monate** 3×/Woche als
Natural-Beginner (Jahr 1: 3–6 kg). `out/buff_v1.png` war die Übertreibung (+8–12 kg, „nicht realistisch" — seine
Worte), `style_I` die realistische Version.

**Grenze, die dazugehört:** Ein Render ist keine Messung. Kg lassen sich aus einem Bild nicht ablesen; die Zahl ist
eine Trainingszeit-Übersetzung, keine Körperanalyse. Echte Zahlen kommen aus Waage (Wochenschnitt), Umfängen und
Fotos im gleichen Licht.

## 3. Realistische 12-Monats-Projektion (3×/Woche, sauber gegessen)

| Zeitpunkt | Körpergewicht | Chest Press Arbeitssätze | e1RM |
|---|---|---|---|
| jetzt | 63 kg | 50 × 9 × 3 | ~65 kg |
| +3 Monate | 64–65 kg | 57,5–62,5 × 8 × 3 | 75–80 kg |
| +6 Monate | 65–66 kg | 65–70 × 8 × 3 | 83–90 kg |
| +9 Monate | 66–68 kg | 70–77,5 × 6–8 × 3 | 88–95 kg |
| +12 Monate | 67–69 kg | 75–85 × 6–8 × 3 | **90–100 kg** |

Die *gute* Kurve. Die *langweilige* (Progression stockt) endet bei 78–85 kg Arbeitsgewicht — immer noch +55 % auf
heute. Realistisch für Jahr 1: **80–90 kg × 6–8**.

## 4. Der Plan, den Nova vorschlagen darf (3×/Woche, Ganzkörper)

Seine vier Maschinen + zwei Ergänzungen, 3 Sätze je Übung, 6–10 Wdh.:

1. **Brustpresse** (Chest Press) — Hauptübung, zuerst
2. **Schulterpresse**
3. **Kabelturm** (Latzug oder Rudern, je nach Aufbau)
4. **Reverse Fly**
5. **Beinpresse oder Kniebeuge** — Beine fehlen sonst komplett; bei 63 kg machen sie einen großen Teil der
   Zunahme und der Optik
6. **Trizeps/Bizeps** am Kabelturm als Superset

**Progression = double progression:** schafft er bei allen 3 Sätzen die obere Wiederholungsgrenze (10), geht
**+2,5 kg** drauf und er fängt wieder bei 6–7 an. Von 3×9 @ 50 kg ist der nächste Schritt **52,5 kg × 7–8 × 3**.

**Ernährung:** bei 63 kg keine Diät — **+250 bis +400 kcal** über Bedarf (grob 2.600–2.900 kcal), **Protein
100–125 g/Tag** (1,6–2 g/kg), Ziel **+0,25–0,4 kg/Woche** auf der Waage.

## 5. Wie das in Nova getrackt werden soll

- **Neue Gewichte** („9 reps 50 kg chest press") → `remember_fact` auf den **bestehenden** Key im Topic `Sport`,
  `kind="state"`, **`pinned=false`** (Messwerte sind keine Constraints — `src/lib/memory.ts:798`). Nie einen
  Zwillings-Key erfinden (`brustpresse` neben `chest_press` ist genau der Fehler von 2026-12-22).
- **Eine Einheit = ein Ledger-Tag**, Details in der Notiz (`log_streak_day` mit `note`) — „ein Workout ist ein Tag,
  nicht ein Call pro Gerät".
- **Körpergewicht** gehört als Fact ins Topic `Sport`/`Gesundheit`, aber nur als *Wochenschnitt* (Einzelwerte
  springen bei 63 kg um ±1 kg durch Wasser).
- **Monatlicher Check**: Foto (gleiches Licht, gleiche Pose), Umfänge Brust / Oberarm entspannt + angespannt /
  Taille, plus ein AMRAP-Satz (3–5 kg unter Arbeitsgewicht, so viele Wdh wie gehen) → daraus e1RM rechnen.
- **Vorgeschlagene Ziele** (Nova legt sie an, nicht Code):
  - bestehendes Habit-Ziel „Muskeln aufbauen" 3×/Woche bleibt die Basis
  - Meilenstein **„Chest Press 80 kg × 6"**
  - Meilenstein **„67 kg Körpergewicht (Wochenschnitt)"**
  - optional Habit **„Protein 100 g+ pro Tag"**

## 6. Was Nova nicht tun soll

- Keinen generischen Push-Tag erfinden (Bankdrücken/Incline/Seitheben) — seine Geräte und Zahlen stehen im
  Sport-Topic (Fall `gym-plan-from-memory` in `scripts/evals/cases.ts`).
- Keine Zahlen als „Aktualisiert" melden, wenn `remember_fact` `NOT CHANGED` sagt.
- Keine Muskelmasse in kg aus einem Foto ableiten — die Zahl aus Abschnitt 2 ist eine **Trainingszeit-Übersetzung
  aus einem KI-Render**, keine Körperanalyse, und sie muss so gekennzeichnet werden, wenn er danach fragt.

## 7. Offene Punkte

- **Größe** fehlt — ohne sie bleibt die kcal-Schätzung eine Spanne.
- Ist „50 kg" der **ganze Stack** oder pro Seite? Bei pro Seite reden wir über ~1,6× Körpergewicht und eine andere
  Trainingserfahrung.
- Studio-Setup der Maschinen (welcher Kabelturm, welche Beinmaschine vorhanden) — für den Plan in Abschnitt 4.
- Ob er die Bulk-Phase wirklich will (67–69 kg) oder erst leaner werden möchte; die Projektion in Abschnitt 3 gilt
  nur mit Kalorienüberschuss.

**Wer das fragt (seit 2026-12-26):** er, wörtlich: *„nova soll mich einfach fragen wenn das unklar ist"*. Also liegt
zu diesen vier Punkten ein **offener Loop** in `open_loops` (Subject `Training`, Thread „Offene Fragen zum
Trainingsplan …", `state='waiting'`, `waiting_on='you'`) — Nova sieht ihn in ihrem Kontext und stellt **eine**
Frage, wenn das Gespräch auf Training kommt, nicht einen Fragenkatalog. Der Code fragt nichts: der Trainingstab
rechnet mit Annahmen und der Doc sagt, welche (Abschnitt 1: „Maschine ≠ Langhantel, manche Stacks zeigen pro
Seite"). Sobald er antwortet: Antwort in diesen Abschnitt, in `memory_facts` (Topic `Sport`) und — wo eine Zahl
dazugehört, z. B. Körpergröße — in `training_log` bzw. den Plan.

## 8. Der Trainingstab (2026-12-26 gebaut)

Sein Ask: *„ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation"*. Der Tab
sitzt zwischen Routine und Kalender und ist die **Historie** — Novas Hälfte bleiben die Memory-Facts (§5).

| Teil | Wo | Was |
|---|---|---|
| Ledger | `training_log` (Migration 0066) | eine Zeile pro Satz (`kind='lift'`) oder pro Waage-Messung (`kind='weight'`), mit Tag, Last, Wdh, Sätzen, Notiz |
| Rechnen | `src/lib/training.ts` | e1RM als **Spanne** (Brzycki + Epley), Wochenschnitt, Double-Progression-Vorschlag, 12-Monats-Projektion, Plan |
| Tür | `/api/training` | GET Übersicht · POST Eintrag (JSON) oder Bild (multipart) · DELETE eine Zeile |
| Tab | `src/components/training/TrainingPanel.tsx` | Ziel + Streak, Bild, Eintragen, Geräte-Karten mit Kurve, Waage, Projektion, Plan |
| Bild | `app_settings.training_motivation_image` | Pfad im **privaten** Bucket `chat-media` (nicht im Repo), `out/style_I.png`; ändern per „Bild ändern" oder `npm run training:image -- <pfad>` |

Was der Tab **nicht** tut: er legt kein Ziel an und schreibt keinen Memory-Fact. Ein neues Gewicht, das Nova kennen
soll, muss sie im Chat per `remember_fact` mitbekommen (§5) — der Tab ist die Kurve, sie ist das Gedächtnis.

**Nachgetragen (Migration 0067):** die Einheiten aus seinen Habit-Notizen vom 18.–23.12. (Schulterpresse 27,5 × 8,
Latzug 40 × 10, Low Pull 12,5 × 10, Trizeps 15 × 10, Hammer Curl 4 × 12/Arm, Reverse Fly 10 × 3, Beinbeuger
8,75 × 10) — wörtlich, ohne erfundene Satzzahlen. „Klimmzüge assistiert @ 21 kg" ist ein **Hilfsgewicht** und
deshalb absichtlich nicht drin. Die Brustpresse-Einheit vom 22.12. steht **einmal** (die Chat-Zahl vom 26.12. ist
dieselbe Einheit).

**Zwei Regeln, die beim Rechnen dazukamen:** unter 5 kg geht der Vorschlag in 1-kg-Schritten (eine 4-kg-Hantel
springt nicht auf 6,5), und das Zielgewicht rastet auf ein 1,25-kg-Raster (8,75 + 2,5 = 11,25, nicht 11,3).
