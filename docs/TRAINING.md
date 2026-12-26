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
| Körpergröße | **179 cm** | seine Antwort, 2026-12-26 — stand schon als `Gesundheit › größe` |
| Alter | **25 Jahre** | seine Nachricht, 2026-12-26 → `Gesundheit › alter` |
| Stack | **50 kg = der ganze Stack**, nicht pro Seite | seine Antwort, 2026-12-26 → `Sport › brustpresse_stack` |
| Studio | **Cleverfit Schlachthausgasse (Wien)** — Kabelturm (u. a. Trizeps-Zug), Standing Leg Curl, Beinstrecker, Beinpresse | seine Antwort, 2026-12-26 → `Sport › studio` |
| Split | **Push / Pull / Legs** | `Sport › split` — *nicht* der Ganzkörper-Tag der ersten Fassung von §4 |
| Bulk | **ja** — Ziel 67–69 kg | seine Antwort, 2026-12-26 → `Sport › muskelaufbau_ziel` |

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

## 4. Der Plan, den Nova vorschlagen darf (3×/Woche, SEIN Split)

**Korrigiert am 26.12.:** die erste Fassung schlug einen Ganzkörper-Tag vor. Er trainiert aber **Push / Pull /
Legs** (`Sport › split`) im **Cleverfit Schlachthausgasse**. Der Plan folgt dem, was er wirklich macht:

1. **Push** — Brustpresse (Hauptübung, zuerst), Schulterpresse, Reverse Fly, Trizeps am Kabelturm
2. **Pull** — Latzug (oder assistierte Klimmzüge, 21 kg Unterstützung), High Pull / Low Pull, Hammer Curl
3. **Legs** — Standing Leg Curl, Beinstrecker, Beinpresse

3 Sätze je Übung, 6–10 Wdh. Pausen: 2–3 Min bei Brust-/Schulterpresse, 60–90 s bei Trizeps und Reverse Fly.

**⚠ Beinpresse nur mit Vorsicht.** Zwei Fakten in `Gesundheit` sind ein Warnsignal: `brustdruck_beimpresse`
(**gepinnt** — „Druck in der Brust beim Anspannen bei Beinpresse — Warnsignal, nicht ignorieren; bei Wiederkehr
abklären lassen") und `schwindel_beinpresse` (Schwindel, Einheit abgebrochen, Gewicht unklar 90 oder 100). Sein
eigener Grundsatz ist `trainingsansatz = bricht Übungen ab, wenn sie nicht mehr gesund wirken`. Also: keine
Beinpresse-Progression anschieben, ohne den Satz daneben zu sagen — der Trainingstab druckt ihn mit dem Plan.

**Progression = double progression:** schafft er bei allen 3 Sätzen 9–10 Wdh, geht **+2,5 kg** drauf und er
fängt wieder bei 7–8 an. Von 3×9 @ 50 kg ist der nächste Schritt **52,5 kg × 7–8 × 3**.

**Ernährung (Bulk bestätigt):** bei 63 kg keine Diät. Mit **179 cm / 63 kg / 25 Jahre**: Grundumsatz ~1.630 kcal
(Mifflin-St Jeor: 10×63 + 6,25×179 − 5×25 + 5), Gesamtbedarf bei 3× Gym + Tennis ~2.500–2.800 kcal → **Bulk-Ziel
~2.800–3.100 kcal/Tag**, **Protein 100–125 g/Tag** (1,6–2 g/kg), **+0,25–0,4 kg/Woche** auf der Waage, Endziel
**67–69 kg**. Steigt der Wochenschnitt nicht, 200 kcal drauf — die Waage ist das Messgerät, nicht die Rechnung.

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

## 7. Offene Punkte — alle vier am 26.12. beantwortet

Er, wörtlich: *„nova soll mich einfach fragen wenn das unklar ist"* — dann gefragt, dann beantwortet:

| Frage | Seine Antwort | Wo es jetzt steht |
|---|---|---|
| Größe? | **179 cm** | stand schon als `Gesundheit › größe` |
| Alter? | **25 Jahre** | `Gesundheit › alter` — damit ist der Grundumsatz ~1.630 kcal und die kcal-Angabe in §4 eine **Zahl** statt einer Spanne |
| 50 kg ganzer Stack oder pro Seite? | **„ganzer stack"** | `Sport › brustpresse_stack` — die e1RM 64–65 kg gilt für die Maschine als Ganzes, nicht 1:1 mit Bankdrücken vergleichbar |
| Welche Geräte? | **Cleverfit Schlachthausgasse**, „da steht eine Menge"; Kabelturm („so ein Zug der auf den Trizeps geht"), Standing Leg Curl, **auch Beinpresse** | `Sport › studio`; Katalog in `src/lib/training.ts` (11 Geräte) |
| Bulk echt? | **„ja schon"** | `Sport › muskelaufbau_ziel` (67–69 kg) + Abschnitt 3 gilt |

Der Loop, der gefragt hat (`open_loops`, Subject `Training`, `state='done'`), ist geschlossen.

**Was noch offen bleibt:** nur noch die Beinpresse-Frage aus Abschnitt 4 — und die ist keine Wissenslücke, sondern
eine offene **Abklärung beim Arzt**. Dazu die zwei vorgeschlagenen Meilensteine (§5: „Chest Press 80 kg × 6",
„67 kg Wochenschnitt") — die legt **Nova** im Chat an, nicht der Code; ob er sie will, hat er noch nicht gesagt.

**Und was beim Nachsehen auffiel (26.12.), das im Chat nie gesagt wurde:** sein Sport-Topic weiß längst mehr als
dieser Doc — `split = Push/Pull/Legs`, `cable_tower_triceps_pull 3×10 @ 15 kg`, `hammer_curl` („nächstes Mal
6 kg"), `leg_extension 3×12 @ 12,5 kg (29.11.)`, `high_pull 3×8 @ 15 kg`, `klimmzuege … 21 kg Unterstützung",
`pausenregel`, `progression = nach 8–10 sauberen Wdh 2,5 kg drauf`, `gym_zeit = abends`,
`legpress_level_tracking = Level immer mit tracken` (Level höher = leichter). Wer den Plan ändert, liest zuerst
diesen Block — nicht nur diese Datei.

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

**Migration 0068 (26.12.):** der Ledger spricht jetzt dieselbe Sprache wie das Gedächtnis — `triceps` wurde zu
`cable_tower_triceps_pull`, `curls` zu `hammer_curl` (Zwillings-Keys, genau der Fehler aus §5), und die
Beinstrecke vom 29.11. (3×12 @ 12,5 kg, stand nur in `Sport › leg_extension`) ist in der Kurve. Der **Plan im Tab
ist sein Push/Pull/Legs-Split** statt des Ganzkörper-Vorschlags, und `PLAN_SAFETY` druckt die Beinpresse-Warnung
mit — ein Plan, der seinem eigenen Log widerspricht, wird ignoriert.

## 9. Machen die Geräte und die Übungen Sinn? (seine Frage, 26.12.)

**Kurz: ja, die Geräte sind für Muskelaufbau nicht schlechter als freie Gewichte.** Maschinen geben denselben
Reiz, lassen sich sicher näher an die Grenze fahren und sind bei 63 kg sogar das bessere Werkzeug — seine
Hammer-Curl-Hantel wiegt 4 kg, da ist der Sprung auf 6 kg ein halber Trainingsfortschritt, während ein Kabelturm
1,25-kg-Schritte kann. Der Hebel liegt **nicht** in der Geräteauswahl, sondern in **Sätzen pro Muskel und Woche**
und in den **Kalorien** (§4).

**Was er pro Woche wirklich macht** (aus `training_log`, je 3 Sätze):

| Tag | Übungen | Sätze |
|---|---|---|
| Push | Brustpresse, Schulterpresse, Reverse Fly, Trizeps | 12 |
| Pull | Latzug, High Pull, Low Pull, Hammer Curl | ~12 |
| Legs | Beinbeuger, Beinstrecker, Beinpresse | 9 |

~33 Sätze/Woche — als Ganzes in Ordnung, **pro Muskel aber ungleich**:

- **Brust: 3 Sätze** (nur die Presse). Genau das, was er am Bild will („vollere Brust"), bekommt am wenigsten
  Reiz. Standard für Wachstum sind 10–20 harte Sätze pro Muskel und Woche (Anfänger eher 8–10) → **Presse auf
  4–5 Sätze**, und wenn im Cleverfit vorhanden 2–3 Sätze **Butterfly / Pec Deck** dazu.
- **Bizeps: 3** (Hammer Curl) → 4–5, gern am Kabelturm statt mit der 4-kg-Hantel.
- **Beinbeuger: 3 → 4–5**, Beinstrecker 3–4. (Sitzender Beinbeuger ist für Hamstrings etwas besser als der
  stehende, weil die Hüfte gebeugt ist — falls vorhanden.)
- **Reverse Fly @ 10 kg × 3 Wdh:** zu schwer für einen kleinen Muskel. 12–15 Wdh mit weniger Gewicht bringen mehr;
  drei Wiederholungen sind ein Test, kein Reiz.
- **Schulterpresse 3, Latzug/High/Low Pull ~9, Trizeps 3** — passt, so lassen.

**Frequenz:** Push/Pull/Legs 3×/Woche heißt 1× pro Muskel und Woche. Bei diesen Volumina geht das in Ordnung,
2× pro Woche wäre leicht besser. Der Umbau lohnt **erst**, wenn die Sätze oben stehen — dann entweder
Ober/Unter im Wechsel (U-B-U / B-U-B) oder ein vierter Tag. **Erst Menge, dann Split.** Sein eigener Vorsatz
dazu steht schon im System: `Ziele › fitness_reassessment` = nach 3 Monaten per Foto/Maßband neu bewerten.

**Beinpresse bleibt die Ausnahme** (§4): kein Progressionsdruck, solange der Druck in der Brust nicht abgeklärt
ist. Beine wachsen trotzdem — Beinbeuger, Beinstrecker, langsames Tempo statt Last.

**Was NICHT das Problem ist:** fehlende freie Gewichte, zu wenig Übungsauswahl, „Maschine ist schlechter".
Die Hauptbremse ist das Essen: ohne +250–400 kcal und 100–125 g Protein passiert mit den Sätzen nichts (§4).

**Nova weiß davon (26.12., auf seinen Wunsch „kannst du das nova irgendwie sagen"):**
- `Sport › plan_audit` — der Audit in ihren Worten (Brust ist der Engpass, die Satz-Empfehlungen, „erst Menge,
  dann Split", Beinpresse-Ausnahme, Essen als Hauptbremse).
- `Sport › studio` — ergänzt um „viele Geräte dort hat er noch NICHT ausprobiert".
- Ein offener Faden in `open_loops`: Subject `Training`, Faden „Neuer Trainingsplan beim nächsten Gym (Geräte,
  die er noch nicht probiert hat)", `state='waiting'`, `waiting_on='you'`, next step: beim nächsten
  Trainings-Gespräch fragen, was er am Gerät gesehen hat, und den Plan gemeinsam neu schreiben. Sein Satz dazu:
  *„das nächste mal im gym machen wir einen neuen plan dann. es gibt viele geräte, die ich noch nicht ausprobiert hab"*.
- Geprüft mit `buildAssistantContext()`: Audit-Fakt, Studio-Fakt und die Faden-Zeile sind im Kontext.
  (`formatThread` druckt Subject + Faden + next step, **nicht** das Detail — der Inhalt steht deshalb im Fakt,
  nicht nur im Faden.)

## 10. Der QR-Code am Gerät (Technogym, 2026-12-26)

Sein Ask: *„es gibt auch den qr code zur technogym app wo das gerät halt steht und alle möglichen metriken. kann
man vielleicht nova auch den code einscannen lassen können? kann aber sein, dass der qr code nur auf die app
verweist… not sure"*.

**Gebaut:** [`src/lib/qr.ts`](../src/lib/qr.ts) — `decodeQrCodes()` liest einen QR mit `sharp` (EXIF-Drehung,
drei Größenstufen 1400 → 800 → 2200 px) und `jsqr`, mit einem eigenen Invertier-Versuch (jsQRs
`inversionAttempts` feuerte im Test **nicht**, 5/6). Der Haken hängt in `describeImage()` (also in **jedem**
Bildweg: `/api/upload` und `/api/media`): der Vision-Text bekommt einen eigenen Block

```
[QR-Code auf dem Bild — exakt dekodiert, nicht geraten]
```

und `IMAGE_PROMPT` sagt dem Modell ausdrücklich, dass es einen QR **nicht** lesen darf (ein erfundenes Link wäre
schlimmer als keines). `scripts/qr-test.ts` (6 Checks) pinnt: exakte Nutzlast, kleiner Code im großen Bild,
hell-auf-dunkel, kein QR → nichts, Block nur wenn Code.

**Was wir noch nicht wissen:** was der Technogym-Code wirklich enthält. Vermutung: ein Deep-Link in die
Technogym-/MyWellness-App, oft mit einer Geräte-ID in der URL. Die Messwerte selbst (Stack-Gewicht, Sitzposition)
wären wahrscheinlich hinter seinem Login. Deshalb ist es ein **Leser, kein Abrufer**: `decodeQrCodes` folgt dem
Link nicht, es gibt keine spekulative Anfrage aus einer Serverless-Function. Das erste echte Foto beantwortet die
Frage in einer Sekunde — er schickt es, Nova sieht die dekodierte Nutzlast im Bildtext.
